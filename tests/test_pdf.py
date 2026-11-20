"""Meaningful round-trip and local-server boundary checks."""
import io
import base64
import json
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path
import pymupdf
from PIL import Image
from pdf_engine import inspect_pdf, parse_svg, render_export, tag, merge_font_subsets, GlyphFont, FontCatalog, prepare_saved_pdf_fonts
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

    def test_local_quoted_clip_reference_is_allowed(self):
        parse_svg('<svg xmlns="http://www.w3.org/2000/svg"><g clip-path="url(&quot;#clip&quot;)"/></svg>')

if __name__=='__main__':unittest.main()
