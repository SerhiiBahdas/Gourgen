import io
import unittest
import pymupdf
from PIL import Image
from pdf_engine import render_export


class StrokeResizeTests(unittest.TestCase):
    def payload(self,fmt):
        return {'svg':'<svg xmlns="http://www.w3.org/2000/svg" width="150" height="100" viewBox="0 0 150 100"><g transform="scale(3 .5)"><rect x="10" y="20" width="20" height="40" fill="none" stroke="black" stroke-width="2.6666667" vector-effect="non-scaling-stroke" data-fixed-stroke="2"/></g></svg>','width':150,'height':100,'format':fmt,'dpi':72,'fonts':[]}

    def test_nonuniformly_stretched_rectangle_keeps_two_point_stroke_in_pdf(self):
        data,kind,warnings=render_export(self.payload('pdf'))
        self.assertEqual(kind,'application/pdf');self.assertEqual(warnings,[])
        with pymupdf.open(stream=data,filetype='pdf') as document:
            rectangles=document[0].get_drawings();self.assertEqual(len(rectangles),1)
            self.assertAlmostEqual(rectangles[0]['width'],2)
            self.assertAlmostEqual(rectangles[0]['rect'].width,60)
            self.assertAlmostEqual(rectangles[0]['rect'].height,20)

    def test_horizontal_and_vertical_strokes_match_after_unequal_resize_in_raster_exports(self):
        for fmt in ['png','tiff']:
            with self.subTest(format=fmt):
                data,_,_=render_export(self.payload(fmt));image=Image.open(io.BytesIO(data)).convert('RGBA')
                def dark(x,y):
                    r,g,b,a=image.getpixel((x,y));return a>128 and max(r,g,b)<80
                self.assertEqual(sum(dark(50,y) for y in range(5,16)),2)
                self.assertEqual(sum(dark(x,20) for x in range(25,36)),2)

    def test_referenced_path_retains_width_when_its_use_is_stretched(self):
        payload=self.payload('png')
        payload['svg']='<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 150 100"><defs><path id="line" d="M10 30H40" stroke="black" fill="none" stroke-width="2"/></defs><use xlink:href="#line" transform="scale(2 .5)" data-fixed-stroke="2" vector-effect="non-scaling-stroke"/></svg>'
        data,_,_=render_export(payload);image=Image.open(io.BytesIO(data)).convert('RGBA')
        self.assertEqual(image.getpixel((40,14)),(0,0,0,255));self.assertEqual(image.getpixel((40,15)),(0,0,0,255))
