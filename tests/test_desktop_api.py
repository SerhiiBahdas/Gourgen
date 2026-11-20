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

    def test_close_completion_requires_an_active_close_request(self):
        with self.assertRaises(ValueError):DesktopAPI().complete_close()
