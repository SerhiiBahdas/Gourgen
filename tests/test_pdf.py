"""Meaningful round-trip and local-server boundary checks."""
import io
import base64
import json
import re
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path
import pymupdf
from PIL import Image
from pdf_engine import inspect_pdf, parse_svg, render_export, tag, merge_font_subsets, GlyphFont, FontCatalog, prepare_saved_pdf_fonts, substitute_family
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.t2CharStringPen import T2CharStringPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont


class PDFTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        doc=pymupdf.open();page=doc.new_page(width=288,height=216)
        page.draw_rect(pymupdf.Rect(20,20,100,100),color=(.1,.4,.3),width=2)
        page.insert_text((25,140),'Scientific poster',fontsize=18)
        cls.pdf=doc.tobytes();doc.close()

    def payload(self,fmt='pdf'):
        imported=inspect_pdf(self.pdf)
        return {'svg':imported['svg'],'fonts':imported['fonts'],'width':288,'height':216,'format':fmt,'dpi':100}

    def test_import_keeps_text_and_vector_paths(self):
        result=inspect_pdf(self.pdf)
        self.assertEqual(result['pages'],1)
        self.assertGreater(result['stats']['textSpans'],0)
        self.assertGreater(result['stats']['paths'],0)
        root=ET.fromstring(result['svg'])
        self.assertTrue(list(root.iter(tag('text'))))
        self.assertEqual(result['width'],288)

    def test_pdf_export_keeps_physical_size_and_vector_content(self):
        data,kind,warnings=render_export(self.payload())
        self.assertEqual(kind,'application/pdf')
        with pymupdf.open(stream=data,filetype='pdf') as doc:
            self.assertEqual(len(doc),1)
            self.assertAlmostEqual(doc[0].rect.width,288)
            self.assertAlmostEqual(doc[0].rect.height,216)
            self.assertGreater(len(doc[0].get_drawings()),2)
            # Outlined glyphs must render; a geometry-only export would have no ink here.
            pix=doc[0].get_pixmap(clip=pymupdf.Rect(20,115,230,150),alpha=False)
            self.assertLess(sum(pix.samples)/len(pix.samples),252)

    def test_editable_pdf_keeps_real_text_and_embeds_fonts(self):
        payload=self.payload();payload['textMode']='editable'
        data,_,warnings=render_export(payload)
        with pymupdf.open(stream=data,filetype='pdf') as doc:
            self.assertIn('Scientific poster',doc[0].get_text())
            self.assertTrue(doc[0].get_fonts())
            for entry in doc[0].get_fonts():self.assertGreater(len(doc.extract_font(entry[0])[3]),0)

    def test_editable_ligature_survives_text_extraction_and_reimport(self):
        builder=FontBuilder(1000,isTTF=True)
        builder.setupGlyphOrder(['.notdef','A','f_t','B'])
        glyphs={}
        for name in ['.notdef','A','f_t','B']:
            pen=TTGlyphPen(None)
            if name!='.notdef':
                pen.moveTo((0,0));pen.lineTo((500,0));pen.lineTo((250,700));pen.closePath()
            glyphs[name]=pen.glyph()
        builder.setupGlyf(glyphs);builder.setupHorizontalMetrics({name:(600,0) for name in glyphs})
        builder.setupHorizontalHeader(ascent=800,descent=-200)
        builder.setupCharacterMap({65:'A',0xE001:'f_t',66:'B'})
        builder.setupNameTable({'familyName':'SemanticTest','styleName':'Regular','fullName':'SemanticTest','psName':'SemanticTest'})
        builder.setupOS2();builder.setupPost();builder.setupMaxp();font_bytes=io.BytesIO();builder.font.save(font_bytes)
        asset={'name':'SemanticTest','format':'ttf','data':base64.b64encode(font_bytes.getvalue()).decode(),
               'textAlternatives':{'\ue001':'ft'}}
        payload={'svg':'<svg xmlns="http://www.w3.org/2000/svg"><text font-family="SemanticTest" font-size="20" x="10" y="35">A\ue001B</text></svg>',
                 'fonts':[asset],'width':100,'height':60,'format':'pdf','textMode':'editable'}
        output,_,warnings=render_export(payload)
        self.assertFalse(warnings)
        with pymupdf.open(stream=output,filetype='pdf') as pdf:
            self.assertIn('AftB',pdf[0].get_text())
            before=pdf[0].get_pixmap(alpha=False)
        imported=inspect_pdf(output)
        self.assertTrue(any('ft' in item.get('textAlternatives',{}).values() for item in imported['fonts']))
        again,_,warnings=render_export({**payload,'svg':imported['svg'],'fonts':imported['fonts'],'textMode':'outlined'})
        self.assertFalse(warnings)
        with pymupdf.open(stream=again,filetype='pdf') as pdf:
            after=pdf[0].get_pixmap(alpha=False)
        self.assertEqual(before.width,after.width)
        self.assertEqual(before.height,after.height)
        # Font paths and glyph positions should remain visually equivalent.
        difference=sum(abs(a-b) for a,b in zip(before.samples,after.samples))/len(before.samples)
        self.assertLess(difference,2)

    def test_embedded_webfonts_resolve_regular_and_bold_faces(self):
        assets=[]
        for filename,weight in [('Arial.ttf','400'),('Arial Bold.ttf','700')]:
            font=TTFont('/System/Library/Fonts/Supplemental/'+filename)
            font.flavor='woff';out=io.BytesIO();font.save(out)
            assets.append({'name':'ScientificSans','format':'woff','data':base64.b64encode(out.getvalue()).decode(),'weight':weight,'style':'normal'})
        catalog=FontCatalog(assets)
        regular=catalog.resolve('ScientificSans',{'font-weight':'400'})[1]
        bold=catalog.resolve('ScientificSans',{'font-weight':'700'})[1]
        self.assertNotEqual(regular.glyph('A'),bold.glyph('A'))
        self.assertEqual(regular.tt['OS/2'].usWeightClass,400)
        self.assertEqual(bold.tt['OS/2'].usWeightClass,700)
        output,_,warnings=render_export({'svg':'<svg xmlns="http://www.w3.org/2000/svg"><text font-family="ScientificSans" font-size="12" x="5" y="20">Regular</text><text font-family="ScientificSans" font-weight="700" font-size="12" x="5" y="40">Bold</text></svg>',
            'fonts':assets,'width':100,'height':60,'format':'pdf','textMode':'editable'})
        self.assertFalse(warnings)
        with pymupdf.open(stream=output,filetype='pdf') as pdf:
            self.assertIn('Regular',pdf[0].get_text());self.assertIn('Bold',pdf[0].get_text())
            self.assertGreaterEqual(len(pdf[0].get_fonts()),2)

    def test_same_named_fonts_with_different_glyph_orders_stay_distinct(self):
        def face(order):
            builder=FontBuilder(1000,isTTF=True);builder.setupGlyphOrder(order);glyphs={}
            for name in order:
                pen=TTGlyphPen(None)
                if name=='A':pen.moveTo((0,0));pen.lineTo((500,0));pen.lineTo((250,700));pen.closePath()
                if name=='B':pen.moveTo((0,0));pen.lineTo((700,0));pen.lineTo((700,700));pen.lineTo((0,700));pen.closePath()
                glyphs[name]=pen.glyph()
            builder.setupGlyf(glyphs);builder.setupHorizontalMetrics({'.notdef':(500,0),'A':(600,0),'B':(800,0)})
            builder.setupHorizontalHeader(ascent=800,descent=-200);builder.setupCharacterMap({65:'A',66:'B'})
            builder.setupNameTable({'familyName':'CollisionFont','styleName':'Regular','fullName':'CollisionFont','psName':'CollisionFont'})
            builder.setupOS2();builder.setupPost();builder.setupMaxp();out=io.BytesIO();builder.font.save(out);return out.getvalue()
        doc=pymupdf.open();page=doc.new_page(width=200,height=120)
        for index,order in enumerate([['.notdef','A','B'],['.notdef','B','A']]):
            name='F'+str(index);page.insert_font(fontname=name,fontbuffer=face(order));page.insert_text((20,40+index*40),'AB',fontname=name,fontsize=20)
        result=inspect_pdf(doc.tobytes());doc.close()
        assets={a['name']:GlyphFont(base64.b64decode(a['data'])) for a in result['fonts']}
        text=list(ET.fromstring(result['svg']).iter(tag('text')))
        self.assertEqual(len({t.get('font-family') for t in text}),2)
        for element in text:
            font=assets[element.get('font-family')]
            self.assertAlmostEqual(font.advance('A'),.6,places=5)
            self.assertAlmostEqual(font.advance('B'),.8,places=5)

    def test_unnamed_cff_glyphs_survive_import_in_distinct_subsets(self):
        family = 'ABCDEF+ScientificSampleVariable-Regular'
        glyphs = ['.notdef', 'A', 'gid00100']

        def cff(advance):
            builder = FontBuilder(1000, isTTF=False)
            builder.setupGlyphOrder(glyphs)
            charstrings = {}
            for glyph, width in zip(glyphs, (500, 600, advance)):
                pen = T2CharStringPen(width, None)
                if glyph != '.notdef':
                    pen.moveTo((0, 0))
                    pen.lineTo((width - 25, 0))
                    pen.lineTo((width / 2, 700))
                    pen.closePath()
                charstrings[glyph] = pen.getCharString()
            builder.setupCFF(family, {'FullName': family, 'FamilyName': family, 'FontBBox': [0, 0, 1000, 800]}, charstrings, {})
            return builder.font['CFF '].compile(builder.font)

        with pymupdf.open() as document:
            page = document.new_page(width=160, height=130)

            def object_ref(definition, data=None):
                ref = document.get_new_xref()
                document.update_object(ref, definition)
                if data is not None:
                    document.update_stream(ref, data)
                return ref

            refs = []
            widths = (430, 890)
            for width in widths:
                stream = object_ref('<< /Subtype /Type1C >>', cff(width))
                desc = object_ref(f'''<< /Type /FontDescriptor /FontName /{family} /Flags 32
                    /FontBBox [0 0 1000 800] /ItalicAngle 0 /Ascent 800 /Descent -200
                    /CapHeight 700 /StemV 80 /FontFile3 {stream} 0 R >>''')
                refs.append(object_ref(f'''<< /Type /Font /Subtype /Type1 /BaseFont /{family}
                    /FirstChar 1 /LastChar 2 /Widths [600 {width}] /FontDescriptor {desc} 0 R
                    /Encoding << /Type /Encoding /Differences [1 /A /gid00100] >> >>'''))
            document.xref_set_key(page.xref, 'Resources', f'<< /Font << /F0 {refs[0]} 0 R /F1 {refs[1]} 0 R >> >>')
            page.set_contents(object_ref('<< >>', b'BT /F0 22 Tf 18 100 Td <0102> Tj ET BT /F1 22 Tf 18 52 Td <0102> Tj ET'))
            expected = page.get_pixmap(alpha=False).samples
            imported = inspect_pdf(document.tobytes())

        root = ET.fromstring(imported['svg'])
        runs = [t for t in root.iter(tag('tspan')) if t.text]
        faces = {asset['name']:asset for asset in imported['fonts']}
        self.assertEqual(len({run.get('font-family') for run in runs}), 2)
        for width, run in zip(widths, runs, strict=True):
            asset = faces[run.get('font-family')]
            self.assertEqual(asset['format'], 'otf')
            self.assertEqual(run.text[0], 'A')
            preserved = run.text[1]
            self.assertTrue('\ue000' <= preserved <= '\uf8ff')
            font = GlyphFont(base64.b64decode(asset['data']))
            self.assertTrue(font.glyph(preserved))
            self.assertAlmostEqual(font.advance(preserved), width / 1000, places=5)
        printed, _, warnings = render_export({**imported, 'format':'pdf', 'textMode':'outlined'})
        self.assertFalse(warnings)
        with pymupdf.open(stream=printed, filetype='pdf') as roundtrip:
            actual = roundtrip[0].get_pixmap(alpha=False).samples
        difference = sum(abs(a-b) for a,b in zip(expected,actual,strict=True)) / len(expected)
        self.assertLess(difference, .2)

    def test_png_resolution(self):
        data,kind,_=render_export(self.payload('png'))
        with Image.open(io.BytesIO(data)) as image:
            self.assertEqual(image.size,(400,300))
        self.assertEqual(kind,'image/png')

    def test_tiff_includes_resolution_and_lzw(self):
        data,kind,_=render_export(self.payload('tiff'))
        with Image.open(io.BytesIO(data)) as image:
            self.assertEqual(image.size,(400,300))
            self.assertEqual(image.info['compression'],'tiff_lzw')
            self.assertAlmostEqual(image.info['dpi'][0],100)
        self.assertEqual(kind,'image/tiff')

    def test_raster_background_changes_only_the_canvas(self):
        svg = '''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40.6 30.6">
          <svg width="40.6" height="30.6" viewBox="0 0 40.6 30.6">
            <rect data-page-background="true" width="40.6" height="30.6" fill="#204060"/>
            <rect x="5" y="5" width="10" height="10" fill="red" opacity=".5"/>
            <rect x="20" y="5" width="10" height="10" fill="white"/>
          </svg>
        </svg>'''
        for fmt in ('png', 'tiff'):
            for background, color in [('transparent',(0,0,0,0)), ('white',(255,255,255,255)), ('page',(32,64,96,255))]:
                with self.subTest(format=fmt, background=background):
                    data, kind, _ = render_export({'svg':svg,'width':40.6,'height':30.6,'dpi':72,
                                                   'format':fmt,'background':background})
                    self.assertEqual(kind, 'image/'+fmt)
                    with Image.open(io.BytesIO(data)) as image:
                        self.assertEqual(image.size, (41,31))
                        rgba = image.convert('RGBA')
                        self.assertEqual(rgba.getpixel((1,1)), color)
                        self.assertEqual(rgba.getpixel((40,30)), color)
                        self.assertEqual(rgba.getpixel((25,10)), (255,255,255,255))
                        if background == 'transparent':
                            self.assertEqual(image.mode, 'RGBA')
                            self.assertEqual(rgba.getpixel((10,10)), (255,0,0,128))
                        if fmt == 'tiff':
                            self.assertEqual(image.info['compression'], 'tiff_lzw')
                            self.assertEqual(image.info['dpi'], (72,72))

    def test_rejects_entities_and_external_resources(self):
        for source in ['<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]><svg/>',
                       '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://example.com/a.png"/></svg>']:
            with self.assertRaises(ValueError):parse_svg(source)

    def test_raster_limit_is_checked(self):
        payload=self.payload('tiff');payload.update(width=4532,height=3024,dpi=600)
        with self.assertRaisesRegex(ValueError,'megapixels'):render_export(payload)

    def test_invalid_page_is_reported(self):
        with self.assertRaisesRegex(ValueError,'page'):inspect_pdf(self.pdf,4)

    def test_multipage_pdf_can_report_count_before_selecting_page(self):
        with pymupdf.open() as document:
            document.new_page(width=200,height=100)
            document.new_page(width=300,height=150).insert_text((20,40),'Second panel')
            source=document.tobytes()
        self.assertEqual(inspect_pdf(source,None),{'pages':2})
        page=inspect_pdf(source,1)
        self.assertEqual((page['page'],page['width'],page['height']),(1,300,150))
        self.assertIn('Second panel',page['svg'])

    def test_legacy_saved_subset_gains_post_table_without_moving_glyphs(self):
        builder=FontBuilder(1000,isTTF=True)
        builder.setupGlyphOrder(['.notdef','A'])
        builder.setupCharacterMap({65:'A'})
        shape=TTGlyphPen(None);shape.moveTo((0,0));shape.lineTo((400,650));shape.lineTo((600,0));shape.closePath()
        builder.setupGlyf({'.notdef':TTGlyphPen(None).glyph(),'A':shape.glyph()})
        builder.setupHorizontalMetrics({'.notdef':(500,0),'A':(650,0)})
        builder.setupHorizontalHeader(ascent=800,descent=-200)
        builder.setupNameTable({'familyName':'TestSubset','styleName':'Regular','psName':'TestSubset'})
        builder.setupOS2()
        output=io.BytesIO();builder.font.save(output)
        data=output.getvalue()
        self.assertNotIn('post',TTFont(io.BytesIO(data)))
        asset={'name':'TestSubset','format':'ttf','data':base64.b64encode(data).decode()}
        prepared=prepare_saved_pdf_fonts([asset])[0]
        repaired=base64.b64decode(prepared['data'])
        self.assertEqual(prepared['codepoints'],[65])
        self.assertIn('post',TTFont(io.BytesIO(repaired)))
        self.assertEqual(GlyphFont(data).glyph('A'),GlyphFont(repaired).glyph('A'))
        self.assertAlmostEqual(GlyphFont(data).advance('A'),GlyphFont(repaired).advance('A'))

    def test_same_name_sparse_font_subsets_keep_both_glyphs(self):
        def subset(letter):
            builder=FontBuilder(1000,isTTF=True);builder.setupGlyphOrder(['.notdef','A','B']);glyphs={}
            for name in ['.notdef','A','B']:
                pen=TTGlyphPen(None)
                if name==letter:
                    pen.moveTo((0,0));pen.lineTo((500,0));pen.lineTo((250,700));pen.closePath()
                glyphs[name]=pen.glyph()
            builder.setupGlyf(glyphs);builder.setupHorizontalMetrics({n:(600,0) for n in glyphs});builder.setupHorizontalHeader(ascent=800,descent=-200)
            builder.setupCharacterMap({65:'A',66:'B'});builder.setupNameTable({'familyName':'TestSubset','styleName':'Regular','fullName':'TestSubset','psName':'TestSubset'})
            builder.setupOS2();builder.setupPost();builder.setupMaxp();out=io.BytesIO();builder.font.save(out)
            return {'name':'SharedSubset','format':'ttf','data':base64.b64encode(out.getvalue()).decode()}
        merged=merge_font_subsets([subset('A'),subset('B')])
        self.assertEqual(len(merged),1)
        font=GlyphFont(base64.b64decode(merged[0]['data']))
        self.assertTrue(font.glyph('A'));self.assertTrue(font.glyph('B'))

    def matplotlib_type3_page(self):
        """A page written the way Matplotlib writes text in its default Type 3 fonts."""
        doc=pymupdf.open();page=doc.new_page(width=200,height=100)
        def add(source,stream=None):
            xref=doc.get_new_xref();doc.update_object(xref,source)
            if stream is not None:doc.update_stream(xref,stream)
            return xref
        advances={'period':300,'zero':600,'four':600}
        glyphs={name:add('<<>>',b'%d 0 0 0 500 700 d1 0 0 500 700 re f'%advance) for name,advance in advances.items()}
        widths=[0]*256
        for code,name in ((46,'period'),(48,'zero'),(52,'four')):widths[code]=advances[name]
        descriptor=add('<< /Type /FontDescriptor /FontName /BMQQDV+TestSans /Flags 32 /FontBBox [-100 -200 1000 900] /Ascent 900 /Descent -200 /CapHeight 0 /XHeight 0 /ItalicAngle 0 /StemV 0 >>')
        font=add('<< /Type /Font /Subtype /Type3 /Name /BMQQDV+TestSans /BaseFont /BMQQDV+TestSans /FontBBox [-100 -200 1000 900] '
            '/FontMatrix [.001 0 0 .001 0 0] /CharProcs << %s >> /Encoding << /Type /Encoding /Differences [46 /period 48 /zero 52 /four] >> '
            '/FirstChar 0 /LastChar 255 /Widths [%s] /FontDescriptor %d 0 R >>'%(' '.join('/%s %d 0 R'%item for item in glyphs.items()),' '.join(map(str,widths)),descriptor))
        # A glyph outside the 8-bit encoding is drawn as a form named after the font and the glyph.
        minus=add('<< /Type /XObject /Subtype /Form /BBox [-100 -200 1000 900] >>',b'100 300 m 700 300 l 700 380 l 100 380 l h f')
        content=add('<<>>',b'q 1 0 0 1 20 50 cm BT /F1 10 Tf 8 0 Td [(0.4)] TJ ET q 0.01 0 0 0.01 0 0 cm /F1-TestSans-minus Do Q Q\n'
            b'q 1 0 0 1 28 30 cm BT /F1 10 Tf 0 0 Td [(0.0)] TJ ET Q\n')
        doc.xref_set_key(page.xref,'Resources','<< /Font << /F1 %d 0 R >> /XObject << /F1-TestSans-minus %d 0 R >> >>'%(font,minus))
        doc.xref_set_key(page.xref,'Contents','%d 0 R'%content)
        data=doc.tobytes();doc.close();return data

    def test_matplotlib_type3_labels_gain_their_minus_sign_and_an_installed_font(self):
        result=inspect_pdf(self.matplotlib_type3_page())
        self.assertEqual(result['stats']['substitutedFonts'],{'TestSans':'Arial'})
        self.assertTrue(any('TestSans' in warning and 'Arial' in warning for warning in result['warnings']))
        root=ET.fromstring(result['svg'])
        # The minus sign is a character of its label, not an outline beside it.
        self.assertFalse([group for group in root.iter(tag('g')) if group.get('clip-path')])
        self.assertFalse(list(root.iter(tag('clipPath'))))
        labels={''.join(text.itertext()):text for text in root.iter(tag('text'))}
        self.assertEqual(set(labels),{'\u22120.4','0.0'})
        arial=GlyphFont(Path('/System/Library/Fonts/Supplemental/Arial.ttf').read_bytes())
        for content,text in labels.items():
            self.assertEqual(text.get('font-family'),'Arial')
            run=text.find(tag('tspan'));xs=[float(value) for value in run.get('x').split()]
            self.assertEqual(len(xs),len(content))
            # Each glyph follows the previous one by an Arial advance, not by the Type 3 font's.
            for index,character in enumerate(content[:-1]):
                self.assertAlmostEqual(xs[index+1]-xs[index],arial.advance(character)*10,places=3)
            # Both labels ended at x = 43 pt in the PDF, so they were aligned on the right.
            origin=float(re.findall(r'[-\d.]+',text.get('transform'))[4])
            self.assertAlmostEqual(origin+xs[-1]+arial.advance(content[-1])*10,43,places=2)

    def test_exported_text_keeps_word_spaces_and_font_names_when_reopened(self):
        svg='<svg xmlns="http://www.w3.org/2000/svg"><text font-family="Arial" font-size="10"><tspan y="40" x="10 15 20.56 22.78 28.34 31.12 33.9">Joint 2</tspan></text><text font-family="Arial" font-weight="bold" font-size="10" x="10" y="60">Bold</text></svg>'
        output,_,warnings=render_export({'svg':svg,'fonts':[],'width':120,'height':80,'format':'pdf','textMode':'editable'})
        self.assertFalse(warnings)
        with pymupdf.open(stream=output,filetype='pdf') as pdf:
            names=sorted(entry[3].split('+')[-1] for entry in pdf[0].get_fonts())
            for xref in range(1,pdf.xref_length()):self.assertNotIn('Gourgen-',pdf.xref_object(xref))
        # Another editor matches these names to the installed faces.
        self.assertEqual(names,['Arial-BoldMT','ArialMT'])
        imported=inspect_pdf(output)
        self.assertEqual(imported['stats']['substitutedFonts'],{})
        labels=[''.join(text.itertext()) for text in ET.fromstring(imported['svg']).iter(tag('text'))]
        # The PDF draws no glyph for the space. The gap between the words stands for it.
        self.assertEqual(labels,['Joint 2','Bold'])

    def test_repeated_editable_exports_embed_the_font_every_time(self):
        import Foundation
        payload={'svg':'<svg xmlns="http://www.w3.org/2000/svg" width="200" height="60" viewBox="0 0 200 60"><text font-family="Arial" font-size="10" x="10" y="20">Joint velocity 0.5</text></svg>',
                 'fonts':[],'width':200,'height':60,'format':'pdf','textMode':'editable'}
        sizes=[]
        for attempt in range(3):
            output,_,warnings=render_export(payload)
            self.assertFalse(warnings)
            with pymupdf.open(stream=output,filetype='pdf') as pdf:
                fonts=pdf[0].get_fonts(full=True)
                self.assertEqual([(entry[3].split('+')[-1],entry[2]) for entry in fonts],[('ArialMT','TrueType')],'export %d'%(attempt+1))
                self.assertIn('Joint velocity 0.5',pdf[0].get_text())
                sizes.append(len(pdf.extract_font(fonts[0][0])[3]))
            # The app's event loop runs between exports. That is when a font
            # whose registration has ended stops working for whoever still holds it.
            Foundation.NSRunLoop.currentRunLoop().runUntilDate_(Foundation.NSDate.dateWithTimeIntervalSinceNow_(.1))
        self.assertEqual(len(set(sizes)),1)
        self.assertGreater(sizes[0],5000)

    def test_reopened_label_keeps_characters_from_both_subsets_of_its_font(self):
        # Cairo embeds Arial twice: one subset for Latin-1, one for every other character.
        svg=('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="120" viewBox="0 0 200 120">'
             '<text font-family="Arial" font-size="10"><tspan y="20" x="10 15.84 21.4 24.18">\u22120.4</tspan></text>'
             '<path d="M0 30H200" stroke="black"/>'
             '<text font-family="Arial" font-size="10" x="10" y="40">\u03b1 = 0.05</text>'
             '<path d="M0 50H200" stroke="black"/>'
             '<text font-family="Arial" font-size="10"><tspan y="80" x="10 15.84">\u22121</tspan></text>'
             '<text font-family="Arial" font-size="10" x="90" y="80">\u03b2</text>'
             '<text font-family="Arial" font-weight="bold" font-size="10" x="96" y="80">B</text></svg>')
        output,_,warnings=render_export({'svg':svg,'fonts':[],'width':200,'height':120,'format':'pdf','textMode':'editable'})
        self.assertFalse(warnings)
        imported=inspect_pdf(output)
        texts=list(ET.fromstring(imported['svg']).iter(tag('text')))
        # Each label is one object again. A label further along the line, or in another face, stays its own.
        self.assertEqual([''.join(text.itertext()) for text in texts],['\u22120.4','\u03b1 = 0.05','\u22121','\u03b2','B'])
        label=texts[0];first,second=label.findall(tag('tspan'))
        self.assertEqual((first.text,second.text),('\u2212','0.4'))
        # Both runs keep their own subset, so every character still has its glyph.
        families=[run.get('font-family') for run in (first,second)]
        self.assertEqual(len(set(families)),2)
        self.assertEqual({family.split('+')[-1] for family in families},{'ArialMT'})
        self.assertLessEqual(set(families),{font['name'] for font in imported['fonts']})
        self.assertIsNone(first.get('data-continues-run'));self.assertEqual(second.get('data-continues-run'),'true')

    def test_unembedded_fonts_fall_back_by_family_class(self):
        self.assertEqual(substitute_family('DejaVuSans'),'Arial')
        self.assertEqual(substitute_family('BMQQDV+DejaVuSans-Bold'),'Arial')
        self.assertEqual(substitute_family('DejaVuSerif'),'Times New Roman')
        self.assertEqual(substitute_family('DejaVuSansMono'),'Courier New')
        self.assertEqual(substitute_family('Times-Roman'),'Times New Roman')
        self.assertEqual(substitute_family('CMR10'),'Times New Roman')
        self.assertEqual(substitute_family('UnknownFace'),'Arial')
        # Standing in for a symbol font would show the wrong signs.
        self.assertIsNone(substitute_family('Symbol'))

    def test_local_quoted_clip_reference_is_allowed(self):
        parse_svg('<svg xmlns="http://www.w3.org/2000/svg"><g clip-path="url(&quot;#clip&quot;)"/></svg>')

if __name__=='__main__':unittest.main()
