"""Native macOS shell. SPDX-License-Identifier: AGPL-3.0-only"""
import base64
import os
import threading
import tempfile
from pathlib import Path
import webview
from webview.menu import Menu, MenuAction, MenuSeparator
from server import MAX_BODY, create_server


PROJECT_SUFFIXES = {'.gourgen', '.json'}
# The endings a saved file may keep, for the endings that have more than one spelling.
SAVE_ENDINGS = {'.gourgen': ('.gourgen', '.json'), '.tiff': ('.tiff', '.tif')}
MAX_FIGURE_BYTES = 64 * 1024 * 1024
PROJECT_SIZE_ERROR = 'Gourgen projects can be up to 192 MB.'


class DesktopAPI:
    _window = None
    _io_lock = threading.Lock()

    def __init__(self):
        self._dirty=False
        self._frontend_ready=False
        self._close_requested=False
        self._allow_close=False
        self._close_lock=threading.Lock()

    def set_dirty(self, value):
        # The close delegate must never wait for JavaScript on Cocoa's main thread.
        # pywebview's native confirmation reads this flag synchronously and safely.
        self._dirty=bool(value)
        self._frontend_ready=True
        if self._window is not None:
            self._window.confirm_close=bool(value)
        return True

    @staticmethod
    def _atomic_write(path,data):
        path=Path(path);path.parent.mkdir(parents=True,exist_ok=True)
        temporary=None
        try:
            with tempfile.NamedTemporaryFile(dir=path.parent,prefix='.'+path.name+'.',suffix='.tmp',delete=False) as stream:
                temporary=Path(stream.name);stream.write(data);stream.flush();os.fsync(stream.fileno())
            if path.exists():temporary.chmod(path.stat().st_mode&0o777)
            temporary.replace(path)
        finally:
            if temporary is not None:temporary.unlink(missing_ok=True)

    @property
    def _recovery_path(self):
        return Path.home()/'Library'/'Application Support'/'Gourgen'/'recovery.gourgen'

    def save_recovery(self, content):
        data=content.encode('utf-8')
        if len(data)>MAX_BODY:
            return False
        path=self._recovery_path
        path.parent.mkdir(parents=True,exist_ok=True)
        with self._io_lock:
            self._atomic_write(path,data)
        return True

    def read_recovery(self):
        path=self._recovery_path
        return path.read_text() if path.exists() else None

    def clear_recovery(self):
        with self._io_lock:
            path=self._recovery_path;path.unlink(missing_ok=True);path.with_suffix('.pending').unlink(missing_ok=True)
            if path.parent.exists():
                for temporary in path.parent.glob('.'+path.name+'.*.tmp'):temporary.unlink(missing_ok=True)
        return True

    def _request_close(self):
        with self._close_lock:
            if self._close_requested:return
            self._close_requested=True
        def dispatch():
            try:self._window.evaluate_js("window.dispatchEvent(new Event('gourgen:close-request'))")
            except Exception:self.cancel_close()
        threading.Thread(target=dispatch,daemon=True).start()

    def confirm_close(self, name):
        if not self._close_requested:return 'cancel'
        from PyObjCTools import AppHelper
        import AppKit
        event=threading.Event();result={'choice':'cancel'}
        def show():
            try:
                alert=AppKit.NSAlert.alloc().init()
                alert.setMessageText_('Save changes to “'+str(name)[:120]+'” before closing?')
                alert.setInformativeText_('Your changes will be lost if you don’t save them.')
                alert.addButtonWithTitle_('Save');alert.addButtonWithTitle_('Don’t Save');cancel=alert.addButtonWithTitle_('Cancel');cancel.setKeyEquivalent_('\x1b')
                answer=alert.runModal();result['choice']={AppKit.NSAlertFirstButtonReturn:'save',AppKit.NSAlertSecondButtonReturn:'discard'}.get(answer,'cancel')
            finally:event.set()
        AppHelper.callAfter(show);event.wait();return result['choice']

    def cancel_close(self):
        with self._close_lock:self._close_requested=False
        return True

    def complete_close(self):
        with self._close_lock:
            if not self._close_requested:raise ValueError('A close request is not active.')
            self._allow_close=True
        from PyObjCTools import AppHelper
        AppHelper.callAfter(self._window.native.performClose_,None)
        return True

    def window_control(self, action):
        selectors={'close':'performClose_','minimize':'performMiniaturize_','zoom':'performZoom_','fullscreen':'toggleFullScreen_'}
        if action not in selectors:raise ValueError('Unknown window action.')
        from PyObjCTools import AppHelper
        AppHelper.callAfter(getattr(self._window.native,selectors[action]),None)
        return True

    def open_files(self, multiple=False):
        result=self._window.create_file_dialog(webview.FileDialog.OPEN,allow_multiple=multiple,
            file_types=('Supported documents (*.pdf;*.svg;*.gourgen;*.json;*.png;*.jpg;*.jpeg;*.webp)', 'All files (*.*)'))
        output=[]
        for item in result or []:
            path=Path(item)
            is_project = path.suffix.lower() in PROJECT_SUFFIXES
            limit = MAX_BODY if is_project else MAX_FIGURE_BYTES
            if path.stat().st_size > limit:
                raise ValueError(PROJECT_SIZE_ERROR if is_project else 'This file exceeds the 64 MB figure import limit.')
            output.append({'name':path.name,'data':base64.b64encode(path.read_bytes()).decode('ascii')})
        return output

    def save_file(self, name, content):
        """Only write to the location explicitly chosen in the native save dialog."""
        name=Path(name).name
        is_project = Path(name).suffix.lower() in PROJECT_SUFFIXES
        if is_project and len(content) > (MAX_BODY + 2) // 3 * 4:
            raise ValueError(PROJECT_SIZE_ERROR)
        result=self._window.create_file_dialog(webview.FileDialog.SAVE,save_filename=name)
        if not result:
            return {'cancelled':True}
        path=Path(result[0] if isinstance(result,(list,tuple)) else result)
        # The Save sheet accepts a name typed without its ending. The Finder and
        # the Open dialog know the file by that ending, so it is added here.
        ending=Path(name).suffix.lower()
        if ending and path.suffix.lower() not in SAVE_ENDINGS.get(ending,(ending,)):
            path=path.with_name(path.name.rstrip('.')+ending)
            # The sheet asked about replacing the name as typed, not this one.
            if path.exists() and not self._confirm_replace(path):
                return {'cancelled':True}
        data=base64.b64decode(content,validate=True)
        if is_project and len(data) > MAX_BODY:
            raise ValueError(PROJECT_SIZE_ERROR)
        with self._io_lock:self._atomic_write(path,data)
        return {'saved':True,'name':path.name}

    def _confirm_replace(self, path):
        from PyObjCTools import AppHelper
        import AppKit
        event=threading.Event();result={'replace':False}
        def show():
            try:
                alert=AppKit.NSAlert.alloc().init()
                alert.setMessageText_('“'+path.name+'” already exists. Do you want to replace it?')
                alert.setInformativeText_('Gourgen added “'+path.suffix+'” to the name you typed. A file with that name is already in “'+path.parent.name+'”.')
                alert.addButtonWithTitle_('Replace');cancel=alert.addButtonWithTitle_('Cancel');cancel.setKeyEquivalent_('\x1b')
                result['replace']=alert.runModal()==AppKit.NSAlertFirstButtonReturn
            finally:event.set()
        AppHelper.callAfter(show);event.wait();return result['replace']


def main():
    server=create_server(native=True)
    thread=threading.Thread(target=server.serve_forever,daemon=True)
    thread.start()
    api=DesktopAPI()
    window=webview.create_window('Gourgen - Scientific Poster Studio',
        'http://127.0.0.1:%s'%server.server_port,js_api=api,
        width=1500,height=960,min_size=(1000,680),background_color='#f4f3f0',text_select=True,confirm_close=True)
    api._window=window
    def window_action(selector):
        def invoke():
            from PyObjCTools import AppHelper
            AppHelper.callAfter(getattr(window.native,selector),None)
        return invoke
    def command(name):
        def invoke():
            text_actions={'undo':'undo:','redo':'redo:','cut':'cut:','copy':'copy:','paste':'paste:','select-all':'selectAll:'}
            focus=window.evaluate_js("""(() => {
                const field = document.activeElement;
                if (field?.id === 'text-editor' ||
                    (field?.matches('[data-live-text-setting]') && !document.querySelector('#live-text-panel').hidden)) return 'canvas';
                return field?.matches('input,textarea,[contenteditable=true]') ? 'input' : 'none';
            })()""") if name in text_actions else 'none'
            if name in text_actions and focus!='none' and not(focus=='canvas' and name in ('undo','redo')):
                import AppKit
                from PyObjCTools import AppHelper
                AppHelper.callAfter(AppKit.NSApplication.sharedApplication().sendAction_to_from_,text_actions[name],None,None)
                return
            window.evaluate_js("document.dispatchEvent(new CustomEvent('gourgen:command',{detail:"+repr(name)+"}))")
        return invoke
    menus=[
        Menu('File',[MenuAction('New Poster…',command('new')),MenuAction('Open…',command('open')),MenuAction('Place Figure…',command('place')),MenuSeparator(),MenuAction('Save Project…',command('save')),MenuAction('Export…',command('export'))]),
        Menu('Edit',[MenuAction('Undo',command('undo')),MenuAction('Redo',command('redo')),MenuSeparator(),MenuAction('Cut',command('cut')),MenuAction('Copy',command('copy')),MenuAction('Paste',command('paste')),MenuAction('Duplicate',command('duplicate')),MenuAction('Delete',command('delete')),MenuAction('Select All',command('select-all'))]),
        Menu('Object',[MenuAction('Group',command('group')),MenuAction('Ungroup',command('ungroup')),MenuAction('Bring to Front',command('front')),MenuAction('Send to Back',command('back')),MenuAction('Replace Font…',command('font-replace'))]),
        Menu('View',[MenuAction('Fit Poster',command('fit')),MenuAction('Fit Selection',command('fit-selection')),MenuAction('100%',command('actual-size')),MenuSeparator(),MenuAction('Grid',command('grid')),MenuAction('Guides…',command('guides')),MenuAction('Check Poster…',command('preflight'))]),
        Menu('Window',[MenuAction('Minimize',window_action('performMiniaturize_')),MenuAction('Zoom',window_action('performZoom_')),MenuAction('Enter / Exit Full Screen',window_action('toggleFullScreen_')),MenuSeparator(),MenuAction('Close Window',window_action('performClose_'))]),
        Menu('Help',[MenuAction('Keyboard Shortcuts',command('shortcuts')),MenuAction('About Gourgen',command('about'))])]
    webview.settings['ALLOW_DOWNLOADS']=False
    webview.settings['SHOW_DEFAULT_MENUS']=False
    def configure_shortcuts():
        import AppKit
        from PyObjCTools import AppHelper
        def configure():
            native=window.native
            previous_delegate=native.delegate()
            class GourgenWindowDelegate(type(previous_delegate)):
                def windowShouldClose_(self,native_window):
                    if api._allow_close or not api._frontend_ready:return True
                    api._request_close();return False
            api._window_delegate=GourgenWindowDelegate.alloc().init()
            native.setDelegate_(api._window_delegate)
            class GourgenApplicationDelegate(AppKit.NSObject):
                def applicationShouldTerminate_(self,app):
                    native.performClose_(None)
                    return AppKit.NSTerminateCancel
                def applicationSupportsSecureRestorableState_(self,app):
                    return True
            api._app_delegate=GourgenApplicationDelegate.alloc().init()
            AppKit.NSApplication.sharedApplication().setDelegate_(api._app_delegate)
            # Keep the native title bar and its traffic-light controls on screen,
            # including on laptop displays smaller than the preferred editor size.
            native.setTitlebarAppearsTransparent_(False)
            native.setTitleVisibility_(AppKit.NSWindowTitleVisible)
            for kind in (AppKit.NSWindowCloseButton,AppKit.NSWindowMiniaturizeButton,AppKit.NSWindowZoomButton):
                button=native.standardWindowButton_(kind)
                if button is not None:button.setHidden_(False);button.setAlphaValue_(1.0)
            native.setCollectionBehavior_(native.collectionBehavior()|AppKit.NSWindowCollectionBehaviorFullScreenPrimary)
            if not native.styleMask()&AppKit.NSWindowStyleMaskFullScreen:
                screen=native.screen() or AppKit.NSScreen.mainScreen();visible=screen.visibleFrame();frame=native.frame()
                frame.size.width=min(frame.size.width,visible.size.width-32)
                frame.size.height=min(frame.size.height,visible.size.height-32)
                frame.origin.x=visible.origin.x+(visible.size.width-frame.size.width)/2
                frame.origin.y=visible.origin.y+(visible.size.height-frame.size.height)/2
                native.setFrame_display_(frame,True)
            menu=AppKit.NSApplication.sharedApplication().mainMenu()
            shortcuts={'New Poster…':('n',False),'Open…':('o',False),'Place Figure…':('o',True),'Save Project…':('s',False),'Export…':('e',True),
                'Undo':('z',False),'Redo':('z',True),'Cut':('x',False),'Copy':('c',False),'Paste':('v',False),'Duplicate':('d',False),'Select All':('a',False),
                'Group':('g',False),'Ungroup':('g',True),'Fit Poster':('0',False),'Fit Selection':('2',False),'100%':('1',False),'Close Window':('w',False),'Minimize':('m',False),'Enter / Exit Full Screen':('f',False)}
            for top in menu.itemArray():
                submenu=top.submenu()
                if not submenu:continue
                for item in submenu.itemArray():
                    # NSApplication terminate: can bypass Python's orderly close
                    # path. Route this single-window app's Quit through its close
                    # delegate, which also checks for unsaved document changes.
                    if str(item.action())=='terminate:' or str(item.keyEquivalent())=='q':item.setTarget_(native);item.setAction_('performClose:')
                    shortcut=shortcuts.get(str(item.title()))
                    if shortcut:
                        key,shift=shortcut;item.setKeyEquivalent_(key)
                        item.setKeyEquivalentModifierMask_(AppKit.NSEventModifierFlagCommand|(AppKit.NSEventModifierFlagShift if shift else 0)|(AppKit.NSEventModifierFlagControl if str(item.title())=='Enter / Exit Full Screen' else 0))
        AppHelper.callAfter(configure)
    try:
        webview.start(configure_shortcuts,debug=os.environ.get('GOURGEN_DEBUG')=='1',private_mode=True,menu=menus)
    finally:
        server.shutdown()
        server.server_close()
        # A webview API callback can still be waiting for a destroyed JS context.
        # After flushing our file writes, do not wait for that callback or run
        # MuPDF native finalizers after the Python runtime has been torn down.
        with api._io_lock:os._exit(0)


if __name__=='__main__':
    main()
