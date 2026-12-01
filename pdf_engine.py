"""Local PDF conversion using public SVG/PDF interfaces. SPDX-License-Identifier: AGPL-3.0-only"""
from __future__ import annotations

import base64
import copy
import io
import math
import re
import xml.etree.ElementTree as ET
import sys
import tempfile
import hashlib
import os
from contextlib import contextmanager
from collections import Counter
from pathlib import Path

import pymupdf
from fontTools.ttLib import TTFont,TTCollection
from fontTools.cffLib import CFFFontSet
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.ttLib.tables._c_m_a_p import CmapSubtable
from fontTools.fontBuilder import FontBuilder
from fontTools.ttLib import newTable
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.basePen import NullPen
from PIL import Image

# CairoSVG uses a dynamically loaded Cairo library. Resolve the bundled copy in a frozen app.
if sys.platform=='darwin':
    import ctypes.util
    _find_library=ctypes.util.find_library
    def _bundled_library(name):
        candidates=[Path(getattr(sys,'_MEIPASS',Path(__file__).parent))/'libcairo.2.dylib',Path('/opt/homebrew/lib/libcairo.2.dylib'),Path('/usr/local/lib/libcairo.2.dylib')]
        candidate=next((p for p in candidates if p.exists()),None)
        return str(candidate) if name in ('cairo','cairo-2','libcairo-2') and candidate else _find_library(name)
    ctypes.util.find_library=_bundled_library
import cairosvg
from cairosvg.surface import PDFSurface,PNGSurface

SVG = 'http://www.w3.org/2000/svg'
XLINK = 'http://www.w3.org/1999/xlink'
ET.register_namespace('', SVG)
ET.register_namespace('xlink', XLINK)
MAX_PIXELS = 160_000_000


class _FixedStrokeContext:
    """Stroke an already constructed Cairo path in page coordinates."""
    def __init__(self,context,surface):self._context=context;self._surface=surface
    def __getattr__(self,name):return getattr(self._context,name)
    def stroke(self):
        surface=self._surface;node=surface.parent_node
        width=surface._fixed_widths.get(node.get('id')) if node is not None else None
        ancestor=getattr(node,'parent',None)
        while width is None and ancestor is not None:
            if ancestor.tag=='marker':break
            if ancestor.tag=='use':width=surface._fixed_widths.get(ancestor.get('id'))
            ancestor=getattr(ancestor,'parent',None)
        if width is None:return self._context.stroke()
        self._context.save()
        try:
            self._context.set_matrix(surface._page_matrix)
            self._context.set_line_width(width)
            self._context.stroke()
        finally:self._context.restore()


class _FixedStrokeSurface:
    def draw(self,node):
        if not getattr(self,'_fixed_context_ready',False):
            self._page_matrix=self.context.get_matrix()
            self.context=_FixedStrokeContext(self.context,self)
            self._fixed_context_ready=True
        return super().draw(node)


def render_svg(source,*,png=False,dpi=96,background_color=None):
    """Render fixed physical stroke widths through nested/unequal transforms."""
    if b'data-fixed-stroke' not in source:
        return cairosvg.svg2png(bytestring=source,dpi=dpi,background_color=background_color) if png else cairosvg.svg2pdf(bytestring=source)
    root=ET.fromstring(source);widths={};sequence=0
    def visit(node,inherited=None):
        nonlocal sequence
        width=inherited
        if 'data-fixed-stroke' in node.attrib:
            try:
                value=float(node.get('data-fixed-stroke'))
                if math.isfinite(value) and 0<=value<=10000:width=value
            except (TypeError,ValueError):pass
        if width is not None and node.tag.rsplit('}',1)[-1] in {'path','rect','circle','ellipse','line','polyline','polygon','text','tspan','use'}:
            if not node.get('id'):
                sequence+=1;node.set('id','gourgen_fixed_stroke_'+str(sequence))
            widths[node.get('id')]=width
        for child in node:visit(child,width)
    visit(root)
    surface=type('GourgenStrokeSurface',(_FixedStrokeSurface,PNGSurface if png else PDFSurface),{'_fixed_widths':widths})
    return surface.convert(bytestring=ET.tostring(root,encoding='utf-8'),dpi=dpi,background_color=background_color)


def tag(name):
    return '{%s}%s' % (SVG, name)


def inspect_pdf(data: bytes, page_index: int | None = 0):
    with pymupdf.open(stream=data, filetype='pdf') as document:
        if document.is_encrypted:
            raise ValueError('This PDF is encrypted. Open an unencrypted copy.')
        if page_index is None:
            if len(document) > 1:
                return {'pages': len(document)}
            page_index = 0
        if not 0 <= page_index < len(document):
            raise ValueError('The requested PDF page does not exist.')
        page = document[page_index]
        spans = [s for b in page.get_text('dict')['blocks'] if b['type'] == 0
                 for line in b['lines'] for s in line['spans']]
        fonts, seen = [], set()
        for entry in page.get_fonts(full=True):
            xref, _, _, name = entry[:4]
            if xref in seen:
                continue
            seen.add(xref)
            try:
                _, extension, _, content = document.extract_font(xref)
                if content:
                    fonts.append({'name': name, 'format': extension, 'resource':xref,
                                  'data': base64.b64encode(content).decode('ascii'), 'subset': '+' in name})
            except (RuntimeError, ValueError):
                pass
        source = page.get_svg_image(text_as_path=False)
        source, fonts, substituted = repair_pdf_fonts(page, source, fonts)
        return {
            'svg': source, 'fonts': fonts,
            'width': page.rect.width, 'height': page.rect.height,
            'pages': len(document), 'page': page_index,
            'stats': {'textSpans': len(spans), 'paths': len(page.get_drawings()),
                      'images': len(page.get_images()), 'fontFamilies': dict(Counter(s['font'] for s in spans)),
                      'substitutedFonts': substituted},
            'warnings': ['PDF text retains its original positions. Use Reflow text to turn selected runs into a text box.']+[
                'This PDF does not carry %s as a reusable font. Its text is set in %s, with that font\'s spacing.' % pair
                for pair in sorted(substituted.items())]
        }


def browser_font_asset(asset, font, *, write=False):
    """Complete PDF font subsets that omit the OpenType PostScript table."""
    codepoints = sorted(font.getBestCmap() or {})
    if 'post' not in font:
        font.getGlyphOrder()
        FontBuilder(font=font, isTTF='glyf' in font).setupPost(
            keepGlyphNames=False, italicAngle=-12 if font['head'].macStyle & 2 else 0)
        write = True
    prepared = {**asset, 'codepoints': codepoints}
    if write:
        output = io.BytesIO()
        font.save(output)
        prepared['data'] = base64.b64encode(output.getvalue()).decode('ascii')
    return prepared


def prepare_saved_pdf_fonts(assets):
    """Upgrade font subsets in projects saved before browser-ready fonts were generated."""
    prepared = []
    for asset in assets:
        try:
            raw = base64.b64decode(asset['data'], validate=True)
            with TTFont(io.BytesIO(raw), fontNumber=0) as font:
                prepared.append(browser_font_asset(asset, font))
        except Exception:
            prepared.append(asset)
    return prepared


NUMBER = re.compile(r'[-+]?(?:\d*\.)?\d+(?:[eE][-+]?\d+)?')
XML_SPACE = '{http://www.w3.org/XML/1998/namespace}space'
# A gap this wide between two glyphs of a run, in ems, separates two words.
WORD_GAP = .15
CONTENT_TOKEN = re.compile(rb'\((?:\\.|[^\\()])*\)|<<|>>|<[^>]*>|/[^\s/\[\]()<>{}%]*|%[^\r\n]*|[\[\]{}]|[^\s/\[\]()<>{}%]+', re.S)
CONTENT_OPERAND = re.compile(rb'[/(<\[\]{}]|[-+]?(?:\d+\.?\d*|\.\d+)$')


def numbers(value):
    return [float(v) for v in NUMBER.findall(value or '')]


def coordinates(values):
    return ' '.join(('%.6f' % value).rstrip('0').rstrip('.') or '0' for value in values)


def multiply_matrices(a, b):
    """Compose two affine matrices. The result applies b, then a."""
    return (a[0]*b[0]+a[2]*b[1],a[1]*b[0]+a[3]*b[1],a[0]*b[2]+a[2]*b[3],a[1]*b[2]+a[3]*b[3],a[0]*b[4]+a[2]*b[5]+a[4],a[1]*b[4]+a[3]*b[5]+a[5])


def invert_matrix(m):
    d=m[0]*m[3]-m[1]*m[2]
    return (m[3]/d,-m[1]/d,-m[2]/d,m[0]/d,(m[2]*m[5]-m[3]*m[4])/d,(m[1]*m[4]-m[0]*m[5])/d)


def transform_point(m, x, y):
    return m[0]*x+m[2]*y+m[4],m[1]*x+m[3]*y+m[5]


def parse_transform(value):
    result=(1,0,0,1,0,0)
    for operation,content in re.findall(r'(matrix|translate|scale|rotate)\(([^)]+)\)',value or ''):
        n=numbers(content)
        if operation=='matrix' and len(n)==6:m=tuple(n)
        elif operation=='translate':m=(1,0,0,1,n[0],n[1] if len(n)>1 else 0)
        elif operation=='scale':m=(n[0],0,0,n[1] if len(n)>1 else n[0],0,0)
        else:continue
        result=multiply_matrices(result,m)
    return result


def text_elements(root):
    """Yield each text element with its matrix in page coordinates."""
    def visit(element,parent):
        matrix=multiply_matrices(parent,parse_transform(element.get('transform')))
        if element.tag==tag('text'):yield element,matrix
        else:
            for child in element:yield from visit(child,matrix)
    yield from visit(root,(1,0,0,1,0,0))


def text_runs(text):
    """The elements of a text object that hold characters and positions."""
    return [run for run in (text,*text.iter(tag('tspan'))) if run.text]


def font_size(text, run=None):
    for element in (run,text):
        found=numbers(element.get('font-size')) if element is not None else []
        if found:return found[0]
    return 0


def face_name(value):
    return re.sub(r'^[A-Z]{6}\+','',(value or '').split(',')[0].strip(' "\''))


def glyph_form_draws(page):
    """Find the characters that Matplotlib drew as forms instead of text.

    A Type 3 font encodes 256 characters. Matplotlib draws every other glyph of
    such a font, usually a minus sign or a Greek letter, as a form named after
    the font and the glyph. Each draw is returned as its character, its font,
    the glyph matrix and the matrix of the text block it belongs to, both in
    page coordinates.
    """
    from fontTools.agl import toUnicode
    document=page.parent
    faces={face_name(entry[3]) for entry in page.get_fonts(full=True) if entry[2]=='Type3' and entry[3]}
    forms={}
    for xref,name,*_ in (page.get_xobjects() if faces else []):
        prefix,separator,glyph=name.rpartition('-')
        face=next((face for face in faces if prefix==face or prefix.endswith('-'+face)),None)
        character=toUnicode(glyph) if separator and face else ''
        if len(character)==1 and character.isprintable() and not character.isspace() and document.xref_get_key(xref,'Matrix')[0]=='null':
            forms[name.encode('latin-1','replace')]=(character,face)
    if not forms:return []
    page_matrix=multiply_matrices(tuple(page.rotation_matrix),tuple(page.transformation_matrix))
    draws=[];stack=[];current=(1,0,0,1,0,0);operands=[]
    for token in CONTENT_TOKEN.findall(page.read_contents()):
        if token[:1]==b'%':continue
        if CONTENT_OPERAND.match(token):
            operands.append(token);continue
        if token==b'q':stack.append(current)
        elif token==b'Q':current=stack.pop() if stack else current
        elif token==b'cm' and len(operands)>=6:
            try:current=multiply_matrices(current,tuple(float(value) for value in operands[-6:]))
            except ValueError:pass
        elif token==b'Do' and stack and operands and operands[-1][1:] in forms:
            draws.append((*forms[operands[-1][1:]],multiply_matrices(page_matrix,current),multiply_matrices(page_matrix,stack[-1])))
        operands=[]
    return draws


def restore_glyph_forms(page, root, run_advances):
    """Return glyphs that a PDF drew as separate outlines to their text.

    Left as outlines, a minus sign is a shape beside its number: it does not
    follow the label's font or size, and it is missing when the label is edited.
    """
    draws=glyph_form_draws(page)
    if not draws:return
    parents={child:parent for parent in root.iter() for child in parent}
    clips={element.get('id'):element for element in root.iter(tag('clipPath'))}
    outlines=[]
    for group in root.iter(tag('g')):
        reference=re.fullmatch(r'url\(#([^)]+)\)',group.get('clip-path',''))
        children=list(group)
        if reference and reference[1] in clips and len(children)==1 and children[0].tag==tag('path') and 'stroke' not in children[0].attrib:
            outlines.append((group,parse_transform(children[0].get('transform'))))
    texts=list(text_elements(root))
    close=lambda a,b,tolerance:all(abs(x-y)<=tolerance for x,y in zip(a,b))
    def page_matrix_of(element):
        matrix=(1,0,0,1,0,0);node=parents.get(element)
        while node is not None:
            matrix=multiply_matrices(parse_transform(node.get('transform')),matrix);node=parents.get(node)
        return matrix
    for character,face,glyph,frame in draws:
        scale=math.hypot(glyph[0],glyph[1])
        found=next((item for item in outlines if close(item[1][:4],glyph[:4],scale*1e-3) and close(item[1][4:],glyph[4:],.02)),None)
        if not found or not scale:continue
        outlines.remove(found);group=found[0];outline=group[0]
        # An em is 1,000 glyph units. Text space has y pointing down the page.
        em=(glyph[0]*1000,glyph[1]*1000,-glyph[2]*1000,-glyph[3]*1000)
        target=None
        for text,matrix in texts:
            size=font_size(text)
            if size and face_name(text.get('font-family'))==face and close([value*size for value in matrix[:4]],em,scale*5) and close(matrix[4:],frame[4:],.02):
                target=(text,matrix,size);break
        if target:
            text,matrix,size=target
            x,y=transform_point(invert_matrix(matrix),*glyph[4:])
            run=next((run for run in text_runs(text) if run in run_advances and len(numbers(run.get('x')))==len(run.text)
                and abs((numbers(run.get('y')) or [0])[0]-y)<=size*.002+.005),None)
            if run is None:
                run=ET.SubElement(text,tag('tspan'),{'y':coordinates([y]),'x':coordinates([x])});run.text=character
                parents[run]=text;run_advances[run]=[None]
            else:
                xs=numbers(run.get('x'));index=sum(1 for value in xs if value<=x)
                xs.insert(index,x);run.text=run.text[:index]+character+run.text[index:]
                run.set('x',coordinates(xs));run_advances[run].insert(index,None)
        else:
            placed=(frame[0],frame[1],-frame[2],-frame[3],frame[4],frame[5])
            size=scale*1000/(math.hypot(frame[0],frame[1]) or 1)
            x,y=transform_point(invert_matrix(placed),*glyph[4:])
            local=multiply_matrices(invert_matrix(page_matrix_of(group)),placed)
            text=ET.Element(tag('text'),{XML_SPACE:'preserve','transform':'matrix(%s)'%coordinates(local),
                'font-size':coordinates([size]),'font-family':face,
                **{name:outline.get(name) for name in ('fill','fill-opacity') if outline.get(name)}})
            run=ET.SubElement(text,tag('tspan'),{'y':coordinates([y]),'x':coordinates([x])});run.text=character
            parent=parents[group];parent.insert(list(parent).index(group),text)
            parents[text]=parent;parents[run]=text;run_advances[run]=[None];texts.append((text,placed))
        parents[group].remove(group)
        clip=clips.get(group.get('clip-path')[5:-1])
        if clip is not None and clip in parents and not any(element.get('clip-path')==group.get('clip-path') for element in root.iter()):
            parents[clip].remove(clip)


def join_split_runs(root, run_advances):
    """Rejoin a line of text that a PDF split where its font changes subset.

    A PDF writer embeds one face as a subset per encoding. The minus sign or
    Greek letter of a label then sits in another subset than its Latin
    characters, and is read as a text object of its own beside the label. Text
    that continues a baseline in another subset of the same face returns to the
    object it continues.
    """
    shared=lambda text:{name:value for name,value in text.attrib.items() if name not in ('font-family','transform','data-unencoded-text')}
    def runs_of(text):
        runs=text_runs(text)
        return runs if runs and not text.text and len(runs)==len(text) else None
    def gap_between(first,second):
        """The space from the end of the first object's last run to the start of the second, if they are one line."""
        before,after=runs_of(first),runs_of(second)
        if not before or not after or shared(first)!=shared(second):return None
        if any(abs(a-b)>1e-6 for a,b in zip(parse_transform(first.get('transform')),parse_transform(second.get('transform')))):return None
        last,next_run=before[-1],after[0]
        families=[run.get('font-family') or text.get('font-family','') for text,run in ((first,last),(second,next_run))]
        if families[0]==families[1] or not face_name(families[0]) or face_name(families[0])!=face_name(families[1]):return None
        size=font_size(first);advances=run_advances.get(last)
        xs,ys,next_xs,next_ys=(numbers(run.get(name)) for run in (last,next_run) for name in ('x','y'))
        if not size or not advances or advances[-1] is None or len(xs)!=len(last.text) or not next_xs or len(ys)!=1 or len(next_ys)!=1:return None
        gap=next_xs[0]-(xs[-1]+advances[-1]*size)
        return gap if abs(ys[0]-next_ys[0])<=size*.02 and -.2*size<=gap<=.8*size else None
    for parent in list(root.iter()):
        current=None
        for child in list(parent):
            gap=gap_between(current,child) if current is not None and child.tag==tag('text') else None
            if gap is None:
                current=child if child.tag==tag('text') else None
                continue
            last=runs_of(current)[-1];size=font_size(current)
            if gap>size*WORD_GAP and not last.text[-1].isspace() and not child[0].text[0].isspace():
                xs=numbers(last.get('x'));advances=run_advances[last]
                xs.append(xs[-1]+advances[-1]*size);last.text+=' ';last.set('x',coordinates(xs));advances.append(gap/size)
            # The editor keeps this run against the end of the one before it when the font or size changes.
            child[0].set('data-continues-run','true')
            for run in list(child):
                # A run that took its font from the object it leaves now names that font itself.
                if not run.get('font-family'):run.set('font-family',child.get('font-family',''))
                current.append(run)
            if 'data-unencoded-text' in child.attrib:current.set('data-unencoded-text',child.get('data-unencoded-text'))
            parent.remove(child)


def separate_words(root, run_advances):
    """Write a space where a positioned run leaves a word gap without a space glyph.

    Many PDF writers place each word and omit the space between them. A text
    object read without those spaces lists and edits as one long word.
    """
    for text in root.iter(tag('text')):
        for run in text_runs(text):
            advances=run_advances.get(run);xs=numbers(run.get('x'));size=font_size(text,run)
            if not advances or not size or not len(xs)==len(run.text)==len(advances):continue
            characters=list(run.text)
            for index in range(len(xs)-1,0,-1):
                advance=advances[index-1]
                if advance is None or characters[index-1].isspace() or characters[index].isspace():continue
                end=xs[index-1]+advance*size;gap=xs[index]-end
                if gap>size*WORD_GAP:
                    characters.insert(index,' ');xs.insert(index,end);advances.insert(index,gap/size)
            if len(characters)!=len(run.text):
                run.text=''.join(characters);run.set('x',coordinates(xs))


SUBSTITUTE_FAMILIES = (
    ('Courier New', r'mono|courier|consol|menlo|monaco|typewriter|^cmtt'),
    ('Arial', r'sans|arial|helvet|grotesk|gothic|verdana|tahoma|calibri|roboto|lato|myriad|frutiger|univers|futura|avenir|segoe|lucida|trebuchet|gill|optima|^cmss|nimbussan|(?:dejavu|vera|liberation|noto)(?!serif)'),
    ('Times New Roman', r'serif|times|georgia|garamond|palatino|cambria|bookman|schoolbook|minion|^cm|computermodern|stix|charter|baskerville|didot|bodoni|caslon|roman|libertin|utopia|nimbusrom'),
)
SYMBOL_FAMILIES = r'symbol|dingbat|wingding|webding|^cmsy|^cmex|^msam|^msbm|awesome|icons?$'


def substitute_family(name):
    """Choose the installed family that stands in for a font a PDF does not carry."""
    key=clean_font_name(name)
    if re.search(SYMBOL_FAMILIES,key):return None
    return next((family for family,pattern in SUBSTITUTE_FAMILIES if re.search(pattern,key)),'Arial')


def substitute_missing_fonts(root, assets, run_advances):
    """Set text whose font the PDF does not carry in an installed family.

    A Type 3 font is a set of drawings, and some PDFs name a font without
    embedding it. The glyph positions in such a PDF belong to a face that can be
    neither shown nor exported, so each run is spaced again for its substitute.
    Returns the substitutions made, as original name to installed family.
    """
    embedded={asset['name'] for asset in assets}
    catalog=None;choices={};substituted={};entries=[]
    def choose(family,attrs):
        nonlocal catalog
        if not family or family in embedded:return None
        key=(family,attrs.get('font-weight'),attrs.get('font-style'))
        if key not in choices:
            catalog=catalog or FontCatalog(assets)
            known=set(catalog.warnings);catalog.resolve(family,attrs)
            substitute=substitute_family(family) if catalog.warnings!=known else None
            choices[key]=None
            if substitute:
                cleaned=clean_font_name(family)
                style={'font-weight':'bold' if attrs.get('font-weight') in ('bold','600','700','800','900') or re.search(r'bold|black|heavy|demi',cleaned) else 'normal',
                       'font-style':'italic' if attrs.get('font-style') in ('italic','oblique') or re.search(r'italic|oblique',cleaned) else 'normal'}
                choices[key]=(substitute,style,catalog.resolve(substitute,style)[1])
        return choices[key]
    for text,matrix in text_elements(root):
        for run in text_runs(text):
            attrs={**text.attrib,**run.attrib}
            family=attrs.get('font-family','').split(',')[0].strip(' "\'')
            choice=choose(family,attrs)
            if not choice:continue
            substitute,style,font=choice
            substituted[face_name(family)]=substitute
            for element in {text,run}:
                # A text object can name one font and a run inside it another.
                if element.get('font-family','').split(',')[0].strip(' "\'')!=family:continue
                element.set('font-family',substitute)
                for name,value in style.items():
                    if value!='normal' or name in element.attrib:element.set(name,value)
            xs=numbers(run.get('x'));ys=numbers(run.get('y'));size=font_size(text,run)
            original=run_advances.get(run)
            if not xs or len(ys)>1 or not size:continue
            if not original or not len(xs)==len(run.text)==len(original):
                # Without a position for every character, let the run flow from its start.
                run.set('x',coordinates(xs[:1]));continue
            advances=[font.advance(character)*size for character in run.text]
            last=original[-1]*size if original[-1] is not None else advances[-1]
            length=math.hypot(matrix[0],matrix[1]) or 1
            direction=(matrix[0]/length,matrix[1]/length);y=ys[0] if ys else 0
            along=lambda x:sum(a*b for a,b in zip(transform_point(matrix,x,y),direction))
            entries.append({'run':run,'advances':advances,'left':xs[0],'right':xs[-1]+last,
                'angle':round(math.atan2(matrix[1],matrix[0]),3),'edges':{'left':along(xs[0]),'right':along(xs[-1]+last)}})
    # A substitute has other widths, so a run cannot keep both of its edges.
    # Runs of different widths that share an edge or a center were aligned
    # there, and stay aligned there. A run with no such neighbor keeps its center.
    tolerance=.3;columns={}
    for entry in entries:
        edges=entry['edges'];edges['center']=(edges['left']+edges['right'])/2;entry['width']=edges['right']-edges['left']
        for kind,value in edges.items():columns.setdefault((entry['angle'],kind,math.floor(value/tolerance)),[]).append(entry)
    for entry in entries:
        votes={}
        for kind,value in entry['edges'].items():
            cell=math.floor(value/tolerance)
            votes[kind]=sum(1 for offset in (-1,0,1) for other in columns.get((entry['angle'],kind,cell+offset),())
                if other is not entry and abs(other['edges'][kind]-value)<=tolerance and abs(other['width']-entry['width'])>.5)
        best=max(votes.values())
        anchor=next((kind for kind in ('left','right') if votes[kind]==best and best>votes['center'] and best>votes['right' if kind=='left' else 'left']),'center')
        total=sum(entry['advances'])
        start=entry['left'] if anchor=='left' else entry['right']-total if anchor=='right' else (entry['left']+entry['right']-total)/2
        positions=[]
        for advance in entry['advances']:
            positions.append(start);start+=advance
        entry['run'].set('x',coordinates(positions))
    return substituted


def repair_pdf_fonts(page, source, assets):
    """Rebuild Unicode cmaps from PDF text traces, rather than assuming a subset has one."""
    traces = {}
    # Union genuinely shared-order sparse subsets first. The merge verifies
    # overlapping outlines; independently renumbered resources remain separate.
    assets=merge_font_subsets(assets)
    cff_candidates={}
    resource_root=Path(getattr(sys,'_MEIPASS',Path(__file__).resolve().parent))
    mapping_path=resource_root/'public/font-maps/source-sans-3.json'
    import json
    source_sans_info=json.loads(mapping_path.read_text()) if mapping_path.exists() else {}
    source_sans_map=source_sans_info.get('glyphToUnicode',{})
    source_sans_text=source_sans_info.get('glyphToText',{})
    # PDF producers may reuse a subset name for independently renumbered glyphs.
    # Such resources must remain distinct; equal glyph counts are not proof that
    # their glyph indices refer to the same outlines.
    duplicates={}
    for asset in assets:duplicates.setdefault(asset['name'],[]).append(asset)
    def distinguish_subset(asset,number):
        name=asset['name']
        prefix='AV'+''.join(chr(65+(number//26**i)%26) for i in (3,2,1,0))
        asset['originalName']=name
        asset['name']=prefix+'+'+re.sub(r'^[A-Z]{6}\+','',name)
    variants={}
    for name,group in duplicates.items():
        if len(group)<2:continue
        candidates=[]
        for index,asset in enumerate(group):
            try:
                font=TTFont(io.BytesIO(base64.b64decode(asset['data'])),fontNumber=0)
                order=font.getGlyphOrder();upem=font['head'].unitsPerEm
                advances=[font['hmtx'].metrics[g][0]/upem for g in order]
                ink=[font['glyf'][g].numberOfContours!=0 for g in order] if 'glyf' in font else [True]*len(order)
                distinguish_subset(asset,asset.get('resource',index+1))
                candidates.append((asset,advances,ink))
            except Exception:continue
        if candidates:
            variants[name]=candidates
            variants[re.sub(r'\s+Regular$','',name)]=candidates
    face_candidates=[]
    for asset in assets:
        try:
            font=TTFont(io.BytesIO(base64.b64decode(asset['data'])),fontNumber=0)
            order=font.getGlyphOrder();upem=font['head'].unitsPerEm
            advances=[font['hmtx'].metrics[g][0]/upem for g in order]
            ink=[font['glyf'][g].numberOfContours!=0 for g in order] if 'glyf' in font else [True]*len(order)
            face_candidates.append((asset,advances,ink))
        except Exception:continue
    for index,asset in enumerate(assets):
        if asset['format'] not in ('cff','cid'):continue
        try:
            cff=CFFFontSet();cff.decompile(io.BytesIO(base64.b64decode(asset['data'])),None);top=cff[cff.fontNames[0]]
            advances=[]
            for name in top.charset:
                top.CharStrings[name].draw(NullPen());advances.append(top.CharStrings[name].width*top.FontMatrix[0])
            original=asset.get('originalName',asset['name'])
            if 'originalName' not in asset and len(duplicates[original])>1:
                distinguish_subset(asset,asset.get('resource',index+1))
            cff_candidates.setdefault(clean_font_name(original),[]).append((asset,top.charset,advances))
            face_candidates.append((asset,advances,[True]*len(advances)))
        except Exception:continue
    spans=page.get_texttrace()
    used_unicode={char[0] for span in spans for char in span['chars'] if 0<=char[0]<=0x10ffff}
    asset_names={asset['name']:asset for asset in assets}
    cluster_codes={}
    def cluster_code(name,gid,sequence):
        key=(name,gid,sequence)
        if key not in cluster_codes:
            code=next((code for code in range(0xe000,0xf900) if code not in used_unicode),None)
            if code is None:raise ValueError('This PDF has too many unencoded text clusters.')
            used_unicode.add(code);cluster_codes[key]=chr(code)
            if sequence is not None:asset_names[name].setdefault('textAlternatives',{})[chr(code)]=sequence
        return cluster_codes[key]
    for span in spans:
        chosen=None
        if any(char[0]==65533 for char in span['chars']):
            # MuPDF can shorten long PostScript names in traces. Advances distinguish
            # independent CFF subsets carrying the same name and glyph indices.
            family=clean_font_name(span['font'])
            candidates=cff_candidates.get(family,[])
            if not candidates and len(family)>18:
                candidates=[candidate for face,group in cff_candidates.items()
                            if face.startswith(family) for candidate in group]
            def score(candidate):
                error=0
                for _,gid,_,bbox in span['chars'][:30]:
                    if gid<0 or gid>=len(candidate[2]):error+=100;continue
                    advance=(bbox[2]-bbox[0] if abs(span['dir'][0])>.9 else bbox[3]-bbox[1])/max(.001,span['size'])
                    error+=abs(candidate[2][gid]-advance)
                return error
            if candidates:chosen=min(candidates,key=score)
        for index,(unicode,gid,origin,bbox) in enumerate(span['chars']):
            if 0 <= unicode <= 0x10ffff and gid>=0:
                alias=None;decoded=chr(unicode)
                cluster=decoded;cursor=index+1
                while cursor<len(span['chars']):
                    extra=span['chars'][cursor]
                    if extra[1]>=0 or not 0<=extra[0]<=0x10ffff or math.hypot(extra[2][0]-origin[0],extra[2][1]-origin[1])>.02:break
                    cluster+=chr(extra[0]);cursor+=1
                if len(cluster)==1:cluster=None
                if unicode==65533 and chosen and gid<len(chosen[1]):
                    alias=chosen[0]['name'];name=chosen[1][gid]
                    number=re.fullmatch(r'gid0*(\d+)',name)
                    if number and 'SourceSans' in alias:
                        global_gid=str(int(number[1]));decoded=source_sans_map.get(global_gid)
                        if not decoded:decoded=cluster_code(alias,gid,source_sans_text.get(global_gid))
                        elif global_gid in source_sans_text and any(0xe000<=ord(c)<=0xf8ff for c in decoded):
                            chosen[0].setdefault('textAlternatives',{})[decoded]=source_sans_text[global_gid]
                    else:
                        from fontTools.agl import toUnicode
                        decoded=toUnicode(name)
                        if len(decoded)!=1:decoded=cluster_code(alias,gid,decoded or None)
                key=(math.floor(origin[0]*2),math.floor(origin[1]*2),unicode)
                advance=(bbox[2]-bbox[0] if abs(span['dir'][0])>.9 else bbox[3]-bbox[1])/max(.001,span['size'])
                used_unicode.update(ord(char) for char in decoded)
                traces.setdefault(key,[]).append((origin[0],origin[1],(gid,alias,decoded,advance,cluster)))
    root = ET.fromstring(source)
    maps = {}
    mul,matrix=multiply_matrices,parse_transform
    # Original advance of each character in a positioned run, in ems.
    run_advances = {}
    def walk(el,parent=(1,0,0,1,0,0),inherited=None,text_root=None):
        inherited=inherited or {}
        attrs={**inherited,**el.attrib};m=mul(parent,matrix(el.get('transform')))
        if el.tag==tag('text'):text_root=el
        if el.tag in (tag('text'),tag('tspan')) and el.text:
            xs=[float(v) for v in re.findall(r'[-+]?(?:\d*\.)?\d+(?:[eE][-+]?\d+)?',el.get('x',''))]
            ys=[float(v) for v in re.findall(r'[-+]?(?:\d*\.)?\d+(?:[eE][-+]?\d+)?',el.get('y',''))]
            family=attrs.get('font-family','')
            decoded_chars=list(el.text)
            located=[]
            for i,char in enumerate(el.text):
                if i>=len(xs) or not ys:continue
                x,y=xs[i],ys[min(i,len(ys)-1)];px=m[0]*x+m[2]*y+m[4];py=m[1]*x+m[3]*y+m[5]
                gx,gy=math.floor(px*2),math.floor(py*2)
                candidates=[entry for ox in (-1,0,1) for oy in (-1,0,1) for entry in traces.get((gx+ox,gy+oy,ord(char)),[])]
                closest=min(candidates,key=lambda entry:(entry[0]-px)**2+(entry[1]-py)**2) if candidates else None
                item=closest[2] if closest and math.hypot(closest[0]-px,closest[1]-py)<.2 else None
                located.append((i,item))
            variant=None
            candidates=[candidate for candidate in face_candidates if candidate[0].get('originalName',candidate[0]['name'])==family]
            if not candidates:candidates=variants.get(family,[])
            if not candidates:
                requested=re.sub(r'^[A-Z]{6}\+','',family)
                if requested=='Times':
                    bold=attrs.get('font-weight') in ('bold','600','700','800','900');italic=attrs.get('font-style') in ('italic','oblique')
                    requested='Times-'+('BoldItalic' if bold and italic else 'Italic' if italic else 'Bold' if bold else 'Roman')
                normalized=clean_font_name(re.sub(r'\s+Regular$','',requested))
                for candidate in face_candidates:
                    name=candidate[0].get('originalName',candidate[0]['name'])
                    simple=clean_font_name(re.sub(r'\s+Regular$','',name))
                    if name==family or simple==normalized or (len(normalized)>18 and simple.startswith(normalized)):candidates.append(candidate)
            if candidates:
                def variant_score(candidate):
                    score=0
                    for i,item in located:
                        if item is None:continue
                        gid,_,decoded,advance,_cluster=item
                        if gid>=len(candidate[1]):score+=100;continue
                        score+=abs(candidate[1][gid]-advance)
                        if not el.text[i].isspace() and not candidate[2][gid]:score+=10
                    return score
                variant=min(candidates,key=variant_score)[0]['name']
            skipped=set()
            for i,item in located:
                if i in skipped:continue
                if item is not None:
                    gid,alias,decoded,_advance,cluster=item
                    alias=alias or variant
                    if cluster and (alias or family) in asset_names and el.text[i:i+len(cluster)]==cluster:
                        decoded=cluster_code(alias or family,gid,cluster)
                        skipped.update(range(i+1,i+len(cluster)))
                    if alias:
                        el.set('font-family',alias)
                        if text_root is not None:text_root.set('font-family',alias)
                        decoded_chars[i]=decoded
                        if any(0xe000<=ord(c)<=0xf8ff for c in decoded) and text_root is not None:text_root.set('data-unencoded-text','true')
                    mapping=maps.setdefault(alias or family,{})
                    for letter in decoded:mapping[ord(letter)]=gid
            kept=[i for i in range(len(decoded_chars)) if i not in skipped]
            el.text=''.join(decoded_chars[i] for i in kept)
            if skipped:
                if len(xs)>1:el.set('x',' '.join(str(value) for i,value in enumerate(xs) if i not in skipped))
                if len(ys)>1:el.set('y',' '.join(str(value) for i,value in enumerate(ys) if i not in skipped))
            if len(xs)==len(decoded_chars) and len(ys)<=1 and len(el.text)==len(kept):
                widths={i:item[3] for i,item in located if item is not None}
                run_advances[el]=[widths.get(i) for i in kept]
        for child in el:walk(child,m,attrs,text_root)
    walk(root)
    restore_glyph_forms(page,root,run_advances)
    join_split_runs(root,run_advances)
    separate_words(root,run_advances)
    for text in root.iter(tag('text')):
        text.set('data-pdf-text','true')
        alternatives={}
        for run in [text,*text.iter(tag('tspan'))]:
            family=run.get('font-family',text.get('font-family',''))
            alternatives.update(asset_names.get(family,{}).get('textAlternatives',{}))
        alternatives={glyph:value for glyph,value in alternatives.items() if glyph in ''.join(text.itertext())}
        if alternatives:
            text.set('data-text-alternatives',json.dumps(alternatives,ensure_ascii=False,separators=(',',':')))
            if not any(0xe000<=ord(char)<=0xf8ff and char not in alternatives for char in ''.join(text.itertext())):
                text.attrib.pop('data-unencoded-text',None)
    for asset in assets:
        mapping=maps.get(asset['name']) or maps.get(re.sub(r'^[A-Z]{6}\+','',asset['name']))
        if not mapping:
            asset.update(prepare_saved_pdf_fonts([asset])[0])
            continue
        data=base64.b64decode(asset['data'])
        output_format=asset['format']
        try:
            font=TTFont(io.BytesIO(data),fontNumber=0);order=font.getGlyphOrder()
            cmap=font.getBestCmap() or {}
            cmap.update({unicode:order[gid] for unicode,gid in mapping.items() if gid<len(order)})
            table=newTable('cmap');table.tableVersion=0;table.tables=[]
            sub=CmapSubtable.newSubtable(12);sub.platformID=3;sub.platEncID=10;sub.language=0;sub.cmap=cmap;table.tables.append(sub)
            font['cmap']=table
        except Exception:
            try:
                cff=CFFFontSet();cff.decompile(io.BytesIO(data),None);top=cff[cff.fontNames[0]];order=top.charset
                upem=round(1/top.FontMatrix[0]);mu=pymupdf.Font(fontbuffer=data)
                builder=FontBuilder(upem,isTTF=False);builder.setupGlyphOrder(order)
                glyph_for_id=lambda gid: ('cid%05d'%gid if 'cid%05d'%gid in top.CharStrings else order[gid] if gid<len(order) else None)
                builder.setupCharacterMap({unicode:glyph_for_id(gid) for unicode,gid in mapping.items() if glyph_for_id(gid)})
                metrics={}
                for name in order:
                    pen=BoundsPen(top.CharStrings);top.CharStrings[name].draw(pen)
                    metrics[name]=(round(top.CharStrings[name].width),round(pen.bounds[0]) if pen.bounds else 0)
                builder.setupHorizontalMetrics(metrics);builder.setupHorizontalHeader(ascent=round(mu.ascender*upem),descent=round(mu.descender*upem))
                family=asset['name'];builder.setupNameTable({'familyName':family,'styleName':'Regular','fullName':family,'psName':re.sub(r'[^A-Za-z0-9-]','',family),'copyright':getattr(top,'Notice','')})
                builder.setupOS2(sTypoAscender=round(mu.ascender*upem),sTypoDescender=round(mu.descender*upem),usWinAscent=round(mu.ascender*upem),usWinDescent=abs(round(mu.descender*upem)))
                builder.setupPost();table=newTable('CFF ');table.cff=cff;builder.font['CFF ']=table;builder.font.sfntVersion='OTTO';builder.setupMaxp();font=builder.font;output_format='otf'
            except Exception:
                continue
        try:
            asset.update(browser_font_asset({**asset,'format':output_format,'unicodeMapped': True}, font, write=True))
        except Exception:
            continue
    # A soft-mask image paired with a single color image can be losslessly embedded as RGBA.
    # This also avoids SVG renderer differences in luminance-mask interpretation.
    masks={el.get('id'):el for el in root.iter(tag('mask'))}
    for el in root.iter():
        match=re.fullmatch(r'url\(#([^)]+)\)',el.get('mask',''))
        if not match or match[1] not in masks:continue
        mask=masks[match[1]];alpha_images=list(mask.iter(tag('image')));images=list(el.iter(tag('image')))
        if len(alpha_images)!=1 or len(images)!=1:continue
        alpha_image,color_image=alpha_images[0],images[0]
        ah=alpha_image.get('{%s}href'%XLINK) or alpha_image.get('href','');ch=color_image.get('{%s}href'%XLINK) or color_image.get('href','')
        if not ah.startswith('data:image/') or not ch.startswith('data:image/'):continue
        try:
            alpha=Image.open(io.BytesIO(base64.b64decode(ah.split(',',1)[1]))).convert('L')
            color=Image.open(io.BytesIO(base64.b64decode(ch.split(',',1)[1]))).convert('RGBA')
            if alpha.size!=color.size:continue
            color.putalpha(alpha);output=io.BytesIO();color.save(output,format='PNG')
            color_image.set('{%s}href'%XLINK,'data:image/png;base64,'+base64.b64encode(output.getvalue()).decode())
            del el.attrib['mask']
        except Exception:
            continue
    assets=merge_font_subsets(assets)
    substituted=substitute_missing_fonts(root,assets,run_advances)
    return ET.tostring(root,encoding='unicode'),assets,substituted


def merge_font_subsets(assets):
    """Union sparse glyf tables for same-name, same-glyph-order PDF subsets."""
    groups={}
    for asset in assets:groups.setdefault(asset['name'],[]).append(asset)
    result=[]
    for name,group in groups.items():
        if len(group)==1:
            result.extend(group);continue
        try:
            tables=[TTFont(io.BytesIO(base64.b64decode(a['data']))) for a in group]
            base=tables[0];order=base.getGlyphOrder()
            if 'glyf' not in base or any('glyf' not in f or len(f.getGlyphOrder())!=len(order) or f['head'].unitsPerEm!=base['head'].unitsPerEm for f in tables):
                result.extend(group);continue
            cmap={}
            for font in tables:
                other_order=font.getGlyphOrder();rename=dict(zip(other_order,order))
                for i,other_name in enumerate(other_order):
                    current=base['glyf'][order[i]];other=font['glyf'][other_name]
                    if current.numberOfContours and other.numberOfContours and current.compile(base['glyf'])!=other.compile(font['glyf']):
                        raise ValueError('These subsets use different glyph indices and cannot be unioned.')
                for unicode,glyph_name in (font.getBestCmap() or {}).items():cmap[unicode]=order[font.getGlyphID(glyph_name)]
                for i,other_name in enumerate(other_order):
                    current=base['glyf'][order[i]];other=font['glyf'][other_name]
                    if current.numberOfContours!=0 or other.numberOfContours==0:continue
                    glyph=copy.deepcopy(other)
                    if glyph.isComposite():
                        for component in glyph.components:component.glyphName=rename[component.glyphName]
                    base['glyf'].glyphs[order[i]]=glyph
                    base['hmtx'].metrics[order[i]]=font['hmtx'].metrics[other_name]
            table=newTable('cmap');table.tableVersion=0;table.tables=[]
            sub=CmapSubtable.newSubtable(12);sub.platformID=3;sub.platEncID=10;sub.language=0;sub.cmap=cmap;table.tables.append(sub);base['cmap']=table
            output=io.BytesIO();base.save(output);asset={**group[0],'data':base64.b64encode(output.getvalue()).decode(),'mergedSubsets':len(group)};result.append(asset)
        except Exception:
            result.extend(group)
    return result


def parse_svg(source: str):
    if len(source) > 180_000_000:
        raise ValueError('The SVG exceeds the 180 MB document limit.')
    if re.search(r'<!\s*(DOCTYPE|ENTITY)', source, re.I):
        raise ValueError('SVG entity declarations are not supported.')
    root = ET.fromstring(source)
    if root.tag != tag('svg'):
        raise ValueError('Expected an SVG document.')
    allowed = {'svg', 'g', 'defs', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon',
               'text', 'tspan', 'textPath', 'image', 'use', 'clipPath', 'mask', 'linearGradient', 'radialGradient',
               'stop', 'pattern', 'symbol', 'marker', 'title', 'desc', 'style'}
    for parent in root.iter():
        for child in list(parent):
            if child.tag.split('}')[-1] not in allowed:
                parent.remove(child)
        for key, value in list(parent.attrib.items()):
            name = key.split('}')[-1].lower()
            if name.startswith('on'):
                del parent.attrib[key]
            elif name in ('href', 'src') and not (value.startswith('#') or re.match(r'data:image/(png|jpeg|jpg|gif|webp);base64,', value, re.I)):
                raise ValueError('External SVG resources are not supported. Embed images before exporting.')
            elif 'url(' in value.lower():
                urls=re.findall(r'url\(\s*[\"\']?([^\"\'\s)]+)',value,re.I)
                if any(not url.startswith('#') for url in urls):
                    raise ValueError('External SVG resource URLs are not supported.')
    return root


def clean_font_name(value):
    return re.sub(r'[^a-z0-9]', '', re.sub(r'^[A-Z]{6}\+', '', value.split(',')[0].strip(' \"\'' )).lower())


SYSTEM_FONTS = {
    'arial': '/System/Library/Fonts/Supplemental/Arial.ttf',
    'arialbold': '/System/Library/Fonts/Supplemental/Arial Bold.ttf',
    'arialitalic': '/System/Library/Fonts/Supplemental/Arial Italic.ttf',
    'arialbolditalic': '/System/Library/Fonts/Supplemental/Arial Bold Italic.ttf',
    'timesnewroman': '/System/Library/Fonts/Supplemental/Times New Roman.ttf',
    'timesnewromanbold': '/System/Library/Fonts/Supplemental/Times New Roman Bold.ttf',
    'timesnewromanitalic': '/System/Library/Fonts/Supplemental/Times New Roman Italic.ttf',
    'timesnewromanbolditalic': '/System/Library/Fonts/Supplemental/Times New Roman Bold Italic.ttf',
    'georgia': '/System/Library/Fonts/Supplemental/Georgia.ttf',
    'couriernew': '/System/Library/Fonts/Supplemental/Courier New.ttf',
    'helveticaneue': '/System/Library/Fonts/HelveticaNeue.ttc',
    'helvetica': '/System/Library/Fonts/Helvetica.ttc',
    'menlo': '/System/Library/Fonts/Menlo.ttc',
}


class GlyphFont:
    def __init__(self, data):
        if data[:4] in (b'wOFF',b'wOF2'):
            wrapped=TTFont(io.BytesIO(data));wrapped.flavor=None
            output=io.BytesIO();wrapped.save(output);data=output.getvalue()
        self.data=data
        self.mu = pymupdf.Font(fontbuffer=data)
        try:
            self.tt = TTFont(io.BytesIO(data), fontNumber=0)
            self.glyphs = self.tt.getGlyphSet()
            self.cmap = self.tt.getBestCmap() or {}
            self.order = self.tt.getGlyphOrder()
            self.upem = self.tt['head'].unitsPerEm
        except Exception:
            cff = CFFFontSet()
            cff.decompile(io.BytesIO(data), None)
            top = cff[cff.fontNames[0]]
            self.glyphs = top.CharStrings
            self.order = top.charset
            self.cmap = {}
            self.upem = 1 / top.FontMatrix[0]

    def glyph(self, char):
        name = self.cmap.get(ord(char))
        if not name:
            index = self.mu.has_glyph(ord(char))
            if not index or index >= len(self.order):
                return None
            name = self.order[index]
        pen = SVGPathPen(self.glyphs)
        self.glyphs[name].draw(pen)
        return pen.getCommands()

    def advance(self, char):
        return self.mu.glyph_advance(ord(char))


class FontCatalog:
    """Resolve exact document faces, with explicit system fallbacks."""
    def __init__(self, assets):
        self.fonts={}
        self.faces={}
        self.text_alternatives={}
        self.warnings=set()
        for index,asset in enumerate(assets):
            try:
                name=asset['name'];key=name if name not in self.fonts else name+'__face'+str(index)
                font=GlyphFont(base64.b64decode(asset['data'],validate=True))
                self.fonts[key]=font
                self.faces.setdefault(name,[]).append((key,font,asset))
                alternatives=asset.get('textAlternatives',{})
                self.text_alternatives[key]={key:value for key,value in (alternatives.items() if isinstance(alternatives,dict) else [])
                    if isinstance(key,str) and len(key)==1 and 0xE000<=ord(key)<=0xF8FF
                    and isinstance(value,str) and 0<len(value)<=16 and all(ord(char)>=32 for char in value)}
            except Exception:continue

    def resolve(self, family, attrs):
        family = family.split(',')[0].strip(' \"\'')
        if family in self.faces:
            def weight(value):
                if value=='bold':return 700
                try:return int(value)
                except (ValueError,TypeError):return 400
            desired=weight(attrs.get('font-weight','400'));slant=attrs.get('font-style','normal')
            def score(face):
                asset=face[2];style=asset.get('style','italic' if re.search('italic|oblique',asset['name'],re.I) else 'normal')
                value=asset.get('weight','700' if 'bold' in asset['name'].lower() else '400')
                return abs(weight(value)-desired)+(1000 if (style in ('italic','oblique'))!=(slant in ('italic','oblique')) else 0)
            selected=min(self.faces[family],key=score)
            return selected[0],selected[1]
        if family in self.fonts:
            return family, self.fonts[family]
        simple=re.sub(r'^[A-Z]{6}\+','',family)
        for candidate,font in self.fonts.items():
            stripped=re.sub(r'^[A-Z]{6}\+','',candidate)
            if stripped==simple or (len(simple)>18 and stripped.startswith(simple)):
                return candidate,font
        # PDF SVG writers sometimes shorten Times family names while retaining style attributes.
        if simple=='Times':
            desired='Times-'+('BoldItalic' if attrs.get('font-style')=='italic' and attrs.get('font-weight') in ('bold','700') else 'Italic' if attrs.get('font-style')=='italic' else 'Bold' if attrs.get('font-weight') in ('bold','700') else 'Roman')
            for candidate,font in self.fonts.items():
                if re.sub(r'^[A-Z]{6}\+','',candidate)==desired:return candidate,font
        key = clean_font_name(family)
        key={'sansserif':'arial','systemui':'helvetica','serif':'timesnewroman','monospace':'menlo'}.get(key,key)
        # A full system font is used only when requested or the named embedded font is unavailable.
        bold = attrs.get('font-weight', 'normal') in ('bold', '600', '700', '800', '900')
        italic = attrs.get('font-style') in ('italic', 'oblique')
        bold=bold or 'bold' in key
        italic=italic or 'italic' in key or 'oblique' in key
        variant = key + ('bold' if bold else '') + ('italic' if italic else '')
        base_key=re.sub(r'(bolditalic|boldoblique|bold|italic|oblique|regular)$','',key)
        path = SYSTEM_FONTS.get(variant) or SYSTEM_FONTS.get(key) or SYSTEM_FONTS.get(base_key)
        if path and Path(path).is_file():
            cache_key = 'system:' + variant
            if cache_key not in self.fonts:
                data=Path(path).read_bytes()
                if Path(path).suffix.lower()=='.ttc':
                    collection=TTCollection(io.BytesIO(data),lazy=True)
                    def score(face):
                        weight=face['OS/2'].usWeightClass if 'OS/2' in face else 400
                        slanted=bool(face['post'].italicAngle) if 'post' in face else False
                        return abs(weight-(700 if bold else 400))+(1000 if slanted!=italic else 0)
                    face=min(collection.fonts,key=score);out=io.BytesIO();face.save(out);data=out.getvalue()
                self.fonts[cache_key] = GlyphFont(data)
            return cache_key, self.fonts[cache_key]
        # Never silently claim an unavailable font was preserved.
        fallback = 'arial'
        self.warnings.add('Font substitution in export: %s -> Arial. Inspect this output before printing.' % family)
        if fallback not in self.fonts:
            self.fonts[fallback] = GlyphFont(Path(SYSTEM_FONTS[fallback]).read_bytes())
        return fallback, self.fonts[fallback]


def outline_text(root, assets):
    """Outline text using the document's fonts. Original SVG transforms remain intact."""
    catalog=FontCatalog(assets)
    fonts=catalog.fonts
    warnings=catalog.warnings
    resolve=catalog.resolve
    defs=ET.Element(tag('defs'))
    root.insert(0,defs)
    glyph_cache={}

    def numbers(value):
        return [float(v) for v in re.findall(r'[-+]?(?:\d*\.)?\d+(?:[eE][-+]?\d+)?', value or '')]

    def convert(text, inherited):
        if text.find('.//'+tag('textPath')) is not None:
            raise ValueError('Path text needs its canvas positions before outlining. Export it from the Gourgen editor.')
        attrs = {**inherited, **text.attrib}
        group = ET.Element(tag('g'), {k:v for k,v in text.attrib.items() if k not in ('x','y','dx','dy','font-family','font-size','font-weight','font-style','text-anchor','letter-spacing')})
        cursor = [0., 0.]

        def run(content, element, style):
            if not content:
                return
            size = float(re.sub(r'[^0-9.eE+-]', '', style.get('font-size', '12')) or 12)
            name, font = resolve(style.get('font-family', 'Arial'), style)
            xs, ys = numbers(element.get('x')), numbers(element.get('y'))
            if xs: cursor[0] = xs[0]
            if ys: cursor[1] = ys[0]
            cursor[0] += float(element.get('dx', '0'))
            cursor[1] += float(element.get('dy', '0'))
            tracking = float(style.get('letter-spacing', '0').replace('px','') or 0)
            anchor = style.get('text-anchor', 'start')
            advance = sum(font.advance(char)*size+tracking for char in content)
            offset = advance/2 if anchor == 'middle' else advance if anchor == 'end' else 0
            baseline = style.get('baseline-shift', '')
            y_shift = -.35*size if baseline == 'super' else .2*size if baseline == 'sub' else 0
            for i, char in enumerate(content):
                if i < len(xs): cursor[0] = xs[i]
                if i < len(ys): cursor[1] = ys[i]
                key = (name, char)
                if key not in glyph_cache:
                    path = font.glyph(char)
                    if path is None and not char.isspace():
                        warnings.add('Font %s lacks U+%04X (%s). Replace this font with a full installed font before printing.' % (name,ord(char),char))
                    glyph_id = 'gourgen_glyph_%d' % len(glyph_cache)
                    glyph_cache[key] = glyph_id if path else None
                    if path:
                        ET.SubElement(defs, tag('path'), {'id': glyph_id, 'd': path})
                if glyph_cache[key]:
                    a = size/font.upem
                    visual = {k:style[k] for k in ('fill','stroke','stroke-width','opacity','fill-opacity','stroke-opacity') if k in style}
                    visual['{%s}href' % XLINK] = '#' + glyph_cache[key]
                    visual['transform'] = 'matrix(%s 0 0 %s %s %s)' % (a,-a,cursor[0]-offset,cursor[1]+y_shift)
                    ET.SubElement(group, tag('use'), visual)
                cursor[0] += font.advance(char)*size+tracking

        def walk(element, style):
            style = {**style, **element.attrib}
            run(element.text, element, style)
            for child in element:
                walk(child, style)
                run(child.tail, ET.Element(tag('tspan')), style)

        walk(text, attrs)
        return group

    def visit(parent, inherited):
        attrs = {**inherited, **parent.attrib}
        for i, child in enumerate(list(parent)):
            if child.tag == tag('text'):
                parent.remove(child)
                parent.insert(i, convert(child, attrs))
            else:
                visit(child, attrs)
    visit(root, {})
    return sorted(warnings)


@contextmanager
def editable_pdf_fonts(root, assets):
    """Register private, per-process font aliases for Cairo's macOS text backend.

    No fonts are installed on the computer. Keeping the real text operators lets
    a journal production editor select and edit labels in the exported PDF.
    """
    if sys.platform!='darwin':
        raise ValueError('Editable PDF font embedding is currently available in the Mac application.')
    import CoreText
    import Foundation
    catalog=FontCatalog(assets)
    registrations=[]
    registered_aliases=set()
    aliases={}
    text_maps={}
    font_names={}
    # Cairo keeps the face it finds under a name for the life of the process,
    # and that face stops working once its registration ends here: the next
    # export under the same name would embed the system's LastResort font. A
    # name that no other export has used is always looked up afresh.
    export_key=os.urandom(16)
    with tempfile.TemporaryDirectory(prefix='gourgen-fonts-') as directory:
        try:
            def alias_for(family,attrs):
                name,font=catalog.resolve(family,attrs)
                if name in aliases:return aliases[name],font
                if not hasattr(font,'tt'):
                    raise ValueError('Font %s cannot be embedded as editable text. Choose a full installed font or Print PDF.'%family)
                readable=re.sub(r'[^A-Za-z0-9-]','',re.sub(r'^[A-Z]{6}\+','',name).replace('system:',''))[:28]
                alias='Gourgen-'+readable+'-'+hashlib.sha256(export_key+font.data).hexdigest()[:16]
                text_maps[alias]=catalog.text_alternatives.get(name,{})
                font_names[alias]=face_names(font,name)
                if alias in registered_aliases:
                    aliases[name]=alias;return alias,font
                table=copy.deepcopy(font.tt)
                # Each alias describes one exact face, whose weight/slant is
                # already in its outlines. Prevent an extra synthetic style.
                for platform,encoding,language in ((3,1,0x409),(1,0,0)):
                    for identifier in (1,4,6,16):table['name'].setName(alias,identifier,platform,encoding,language)
                    for identifier in (2,17):table['name'].setName('Regular',identifier,platform,encoding,language)
                if 'OS/2' in table:
                    table['OS/2'].usWeightClass=400
                    table['OS/2'].fsSelection=(table['OS/2'].fsSelection&~0x21)|0x40
                if 'head' in table:table['head'].macStyle=0
                if 'CFF ' in table:
                    cff=table['CFF '].cff;cff.fontNames=[alias]
                    top=cff[0];top.FullName=alias;top.FamilyName=alias
                path=Path(directory)/(alias+('.otf' if table.sfntVersion=='OTTO' else '.ttf'))
                table.save(path)
                url=Foundation.NSURL.fileURLWithPath_(str(path))
                ok,error=CoreText.CTFontManagerRegisterFontsForURL(url,CoreText.kCTFontManagerScopeProcess,None)
                if not ok:raise ValueError('Could not prepare the document font for editable PDF: %s'%family)
                registrations.append(url);registered_aliases.add(alias);aliases[name]=alias
                return alias,font

            def walk(element,inherited):
                attrs={**inherited,**element.attrib}
                if element.tag in (tag('text'),tag('tspan'),tag('textPath')):
                    alias,font=alias_for(attrs.get('font-family','Arial'),attrs)
                    for char in element.text or '':
                        if not char.isspace() and ord(char) not in font.cmap and not font.mu.has_glyph(ord(char)):
                            catalog.warnings.add('Font %s lacks U+%04X (%s). Choose a full installed font before export.'%(attrs.get('font-family','Arial'),ord(char),char))
                    element.set('font-family',alias)
                    element.set('font-weight','normal');element.set('font-style','normal')
                for child in element:walk(child,attrs)
            walk(root,{})
            yield catalog.warnings,text_maps,font_names
        finally:
            for url in reversed(registrations):
                CoreText.CTFontManagerUnregisterFontsForURL(url,CoreText.kCTFontManagerScopeProcess,None)


def restore_pdf_text_semantics(pdf, text_maps):
    """Keep the glyphs intact while exposing real text in Cairo's ToUnicode maps."""
    ligatures={chr(code):text for code,text in ((0xFB00,'ff'),(0xFB01,'fi'),(0xFB02,'fl'),
        (0xFB03,'ffi'),(0xFB04,'ffl'),(0xFB05,'st'),(0xFB06,'st'))}
    streams={}
    for page in pdf:
        for entry in page.get_fonts():
            alias=re.sub(r'^[A-Z]{6}\+','',entry[3])
            kind,value=pdf.xref_get_key(entry[0],'ToUnicode')
            if kind!='xref':continue
            xref=int(value.split()[0]);mapping={**ligatures,**text_maps.get(alias,{})}
            if xref in streams and streams[xref]!=mapping:
                # A shared character map cannot safely carry font-specific PUA meanings.
                streams[xref]=ligatures
            else:streams[xref]=mapping
    for xref,mapping in streams.items():
        source=pdf.xref_stream(xref)
        if not source:continue
        try:content=source.decode('ascii')
        except UnicodeDecodeError:continue
        def block(match):
            def pair(item):
                try:original=bytes.fromhex(item.group(2)).decode('utf-16-be')
                except (ValueError,UnicodeDecodeError):return item.group(0)
                replacement=mapping.get(original)
                if not replacement:return item.group(0)
                try:encoded=replacement.encode('utf-16-be').hex()
                except UnicodeEncodeError:return item.group(0)
                return '<%s> <%s>'%(item.group(1),encoded)
            body=re.sub(r'<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>',pair,match.group(2))
            return match.group(1)+body+match.group(3)
        updated=re.sub(r'(\d+\s+beginbfchar\s+)(.*?)(\s+endbfchar)',block,content,flags=re.S)
        if updated!=content:pdf.update_stream(xref,updated.encode('ascii'))


def face_names(font, name):
    """The PostScript and family names other editors know a face by."""
    def own(identifier):
        try:value=font.tt['name'].getDebugName(identifier)
        except Exception:value=None
        return value if value and value.isprintable() and len(value)<64 and 'Gourgen-' not in value else None
    postscript=own(6)
    if not postscript or not re.fullmatch(r'[A-Za-z0-9._-]+',postscript):
        # A subset taken from a PDF often has no name table. Its asset is named after the PDF font.
        postscript=face_name(re.sub(r'__face\d+$','',re.sub(r'^system:','',name)))
        if re.fullmatch(r'Gourgen-.+-[0-9a-f]{16}',postscript):postscript=re.sub(r'^(?:Gourgen-)+|-[0-9a-f]{16}$','',postscript)
        postscript=re.sub(r'[^A-Za-z0-9._-]','',postscript) or 'Font'
    return postscript,own(16) or own(1) or postscript


def restore_pdf_font_names(pdf, names):
    """Name each embedded face as other editors know it.

    Export registers every face under a private alias so that Cairo embeds that
    exact face. The alias has done its work once the PDF exists.
    """
    for xref in range(1,pdf.xref_length()):
        for key in ('BaseFont','FontName','FontFamily'):
            try:kind,value=pdf.xref_get_key(xref,key)
            except Exception:break
            if kind=='name':
                subset,plus,alias=value[1:].rpartition('+')
                if alias in names:pdf.xref_set_key(xref,key,'/'+subset+plus+names[alias][0])
            elif kind=='string' and value in names:
                pdf.xref_set_key(xref,key,pymupdf.get_pdf_str(names[value][1]))


def render_raster(root, payload, fmt, width, height):
    dpi = int(payload.get('dpi', 150))
    if not 36 <= dpi <= 600:
        raise ValueError('Resolution must be between 36 and 600 DPI.')
    w, h = round(width*dpi/72), round(height*dpi/72)
    if w < 1 or h < 1:
        raise ValueError('The export is smaller than one pixel. Increase the DPI.')
    if w*h > MAX_PIXELS:
        raise ValueError('This image exceeds 160 megapixels. Use a lower DPI or vector PDF.')

    background = payload.get('background', 'page')
    if background not in ('page', 'white', 'transparent'):
        raise ValueError('Choose Page color, White, or Transparent.')
    canvas_color = '#fff' if background == 'white' or (background == 'page' and fmt == 'tiff') else None
    for parent in root.iter():
        for child in list(parent):
            if 'data-page-background' not in child.attrib:
                continue
            if background == 'page':
                color = child.get('fill', '')
                if not re.fullmatch(r'#(?:[0-9a-f]{3}|[0-9a-f]{6})', color, re.I):
                    continue
                canvas_color = color
            # Paint the background on the output surface, including fractional page edges.
            parent.remove(child)

    warnings = outline_text(root, payload.get('fonts', []))
    png = render_svg(ET.tostring(root, encoding='utf-8'), png=True, dpi=dpi, background_color=canvas_color)
    output = io.BytesIO()
    with Image.open(io.BytesIO(png)) as image:
        raster = image
        if canvas_color and image.mode == 'RGBA':
            raster = Image.new('RGB', image.size, canvas_color)
            raster.paste(image, mask=image.getchannel('A'))
        elif background == 'transparent' and image.mode != 'RGBA':
            raster = image.convert('RGBA')
        options = {'compression': 'tiff_lzw'} if fmt == 'tiff' else {}
        raster.save(output, format=fmt.upper(), dpi=(dpi,dpi), **options)
    return output.getvalue(), 'image/'+fmt, warnings


def render_export(payload):
    root = parse_svg(payload['svg'])
    fmt = payload.get('format', 'pdf').lower()
    if fmt not in ('pdf','png','tiff'):
        raise ValueError('Choose PDF, PNG, or TIFF.')
    width, height = float(payload['width']), float(payload['height'])
    if not all(math.isfinite(n) and 0 < n <= 14400 for n in (width,height)):
        raise ValueError('Page dimensions must be between 0 and 200 inches.')
    root.set('width', str(width)+'pt'); root.set('height', str(height)+'pt')
    if fmt != 'pdf':
        return render_raster(root, payload, fmt, width, height)
    editable=payload.get('textMode')=='editable'
    if editable:
        with editable_pdf_fonts(root,payload.get('fonts',[])) as (font_warnings,text_maps,font_names):
            pdf_data=render_svg(ET.tostring(root,encoding='utf-8'))
            warnings=sorted(font_warnings)
    else:
        warnings=outline_text(root,payload.get('fonts',[]))
        source=ET.tostring(root,encoding='utf-8')
        pdf_data=render_svg(source)
    with pymupdf.open(stream=pdf_data, filetype='pdf') as pdf:
        if editable:
            restore_pdf_text_semantics(pdf,text_maps)
            restore_pdf_font_names(pdf,font_names)
        metadata = pdf.metadata
        metadata['title'] = payload.get('name', 'Gourgen poster')[:200]
        # Retain the actual conversion library's producer attribution.
        metadata['creator'] = 'Gourgen (AGPL-3.0-only)'
        if 'PyMuPDF' not in (metadata.get('producer') or ''):
            metadata['producer']=(metadata.get('producer') or 'Cairo')+'; PyMuPDF '+pymupdf.VersionBind
        pdf.set_metadata(metadata)
        return pdf.tobytes(garbage=4, deflate=True), 'application/pdf', warnings
