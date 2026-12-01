import unittest
import base64
import tempfile
from pathlib import Path
from unittest.mock import patch
from desktop import DesktopAPI

class DesktopAPITests(unittest.TestCase):
    def test_bridge_exposes_intentional_methods_only(self):
        api=DesktopAPI()
        public={name for name in dir(api) if not name.startswith('_')}
        self.assertEqual(public,{'set_dirty','save_recovery','read_recovery','clear_recovery','open_files','save_file','window_control','confirm_close','cancel_close','complete_close'})
        self.assertTrue(all(callable(getattr(api,name)) for name in public))

    def test_dirty_updates_close_flag_without_javascript(self):
        class Window:
            confirm_close=False
        api=DesktopAPI();api._window=Window()
        api.set_dirty(True);self.assertTrue(api._window.confirm_close)
        api.set_dirty(False);self.assertFalse(api._window.confirm_close)

    def test_window_actions_are_restricted_to_named_controls(self):
        with self.assertRaises(ValueError):DesktopAPI().window_control('evaluate_js')

    def test_failed_atomic_write_keeps_previous_recovery_and_removes_temporary_file(self):
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/'recovery.gourgen'
            class API(DesktopAPI):
                @property
                def _recovery_path(self):return path
            api=API();api.save_recovery('previous good copy')
            with patch('desktop.os.fsync',side_effect=OSError('simulated disk failure')):
                with self.assertRaises(OSError):api.save_recovery('new copy')
            self.assertEqual(api.read_recovery(),'previous good copy');self.assertEqual(list(Path(folder).glob('*.tmp')),[])
            api.clear_recovery();self.assertFalse(path.exists())

    def test_cancelled_project_save_preserves_recovery(self):
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/'recovery.gourgen'
            class API(DesktopAPI):
                @property
                def _recovery_path(self):return path
            class Window:
                def create_file_dialog(self,*args,**kwargs):return None
            api=API();api._window=Window();api.save_recovery('unsaved work')
            self.assertTrue(api.save_file('poster.gourgen',base64.b64encode(b'project').decode())['cancelled'])
            self.assertEqual(api.read_recovery(),'unsaved work')

    def test_projects_reopen_above_the_figure_import_limit(self):
        with tempfile.TemporaryDirectory() as folder, patch('desktop.MAX_FIGURE_BYTES', 20), patch('desktop.MAX_BODY', 64):
            path = Path(folder) / 'large.GOURGEN'
            class Window:
                def create_file_dialog(self, *args, **kwargs):
                    return [str(path)]
            api = DesktopAPI()
            api._window = Window()
            data = b'{"format":"gourgen","version":1}'
            content = base64.b64encode(data).decode()
            self.assertTrue(api.save_file(path.name, content)['saved'])
            self.assertEqual(api.open_files(), [{'name': path.name, 'data': content}])

            figure = path.with_suffix('.svg')
            path.rename(figure)
            path = figure
            with self.assertRaisesRegex(ValueError, 'figure import limit'):
                api.open_files()

    def test_oversized_project_cannot_overwrite_a_saved_copy(self):
        with tempfile.TemporaryDirectory() as folder, patch('desktop.MAX_BODY', 7):
            path = Path(folder) / 'poster.gourgen'
            path.write_bytes(b'saved')
            class Window:
                def create_file_dialog(self, *args, **kwargs):
                    return [str(path)]
            api = DesktopAPI()
            api._window = Window()
            content = base64.b64encode(b'12345678').decode()
            with self.assertRaisesRegex(ValueError, 'projects can be up to'):
                api.save_file(path.name, content)
            self.assertEqual(path.read_bytes(), b'saved')

    def saved_as(self,folder,offered,typed,content=b'data',replace=None):
        """Save through a sheet in which the user typed a name of their own."""
        class Window:
            def create_file_dialog(self,*args,**kwargs):return [str(Path(folder)/typed)]
        api=DesktopAPI();api._window=Window()
        with patch.object(DesktopAPI,'_confirm_replace',return_value=replace) as asked:
            result=api.save_file(offered,base64.b64encode(content).decode())
        return result,asked

    def test_name_typed_without_its_ending_gets_the_ending(self):
        with tempfile.TemporaryDirectory() as folder:
            for offered,typed,written in [('Untitled poster.gourgen','Figure 2','Figure 2.gourgen'),('plot.pdf','final','final.pdf'),
                    ('plot.svg','final.v2','final.v2.svg'),('plot.png','panel.','panel.png'),('plot.tiff','scan','scan.tiff')]:
                with self.subTest(typed=typed):
                    result,asked=self.saved_as(folder,offered,typed)
                    self.assertEqual(result,{'saved':True,'name':written})
                    self.assertEqual((Path(folder)/written).read_bytes(),b'data')
                    self.assertFalse((Path(folder)/typed).exists());asked.assert_not_called()

    def test_name_typed_with_an_accepted_ending_is_kept(self):
        with tempfile.TemporaryDirectory() as folder:
            for offered,typed in [('poster.gourgen','poster.GOURGEN'),('poster.gourgen','backup.json'),('plot.tiff','scan.tif'),('plot.pdf','Final.PDF')]:
                with self.subTest(typed=typed):
                    result,asked=self.saved_as(folder,offered,typed)
                    self.assertEqual(result,{'saved':True,'name':typed});asked.assert_not_called()

    def test_added_ending_never_replaces_a_file_without_asking(self):
        with tempfile.TemporaryDirectory() as folder:
            existing=Path(folder)/'Figure 2.gourgen';existing.write_bytes(b'earlier work')
            # The sheet checked "Figure 2", which does not exist, so it asked nothing.
            result,asked=self.saved_as(folder,'Untitled poster.gourgen','Figure 2',replace=False)
            self.assertEqual(result,{'cancelled':True});asked.assert_called_once_with(existing)
            self.assertEqual(existing.read_bytes(),b'earlier work');self.assertFalse((Path(folder)/'Figure 2').exists())
            result,asked=self.saved_as(folder,'Untitled poster.gourgen','Figure 2',content=b'new work',replace=True)
            self.assertEqual(result,{'saved':True,'name':'Figure 2.gourgen'});self.assertEqual(existing.read_bytes(),b'new work')

    def test_close_completion_requires_an_active_close_request(self):
        with self.assertRaises(ValueError):DesktopAPI().complete_close()
