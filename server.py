"""Loopback-only application server. SPDX-License-Identifier: AGPL-3.0-only"""
from __future__ import annotations
import argparse
import base64
import json
import mimetypes
import secrets
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

from pdf_engine import inspect_pdf, prepare_saved_pdf_fonts, render_export

ROOT = Path(getattr(sys, '_MEIPASS', Path(__file__).resolve().parent))
if hasattr(sys, '_MEIPASS') and (ROOT.parent/'Resources'/'index.html').is_file():
    ROOT=ROOT.parent/'Resources'
ROOT=ROOT.resolve()
ENGINE_LOCK = threading.Lock()  # MuPDF must not be used concurrently across threads.
MAX_BODY = 192 * 1024 * 1024


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        if self.server.verbose:
            super().log_message(fmt,*args)

    def reply(self, status, data, kind='application/json'):
        if isinstance(data, (dict,list)):
            data = json.dumps(data).encode()
        elif isinstance(data,str):
            data = data.encode()
        self.send_response(status)
        self.send_header('Content-Type', kind)
        self.send_header('Content-Length', str(len(data)))
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Cache-Control','no-store')
        # pywebview's own API binder constructs Function wrappers. Only the desktop
        # process enables that capability; imported SVG never supplies script code.
        scripts="'self' 'unsafe-eval'" if self.server.native else "'self'"
        self.send_header('Content-Security-Policy', "default-src 'self'; script-src "+scripts+"; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data: blob:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'")
        self.end_headers()
        self.wfile.write(data)

    def valid_host(self):
        return self.headers.get('Host') in ('127.0.0.1:%s'%self.server.server_port, 'localhost:%s'%self.server.server_port)

    def do_GET(self):
        if not self.valid_host():
            return self.reply(403,{'error':'Invalid host.'})
        path=urlparse(self.path).path
        if path=='/api/config':
            return self.reply(200,{'token':self.server.token,'version':'0.1.0','platform':sys.platform,'native':self.server.native,'maxProjectBytes':MAX_BODY})
        if path=='/api/health':
            return self.reply(200,{'ok':True})
        relative = 'index.html' if path=='/' else path.lstrip('/')
        # Serve application assets only, never arbitrary project files or user documents.
        if relative not in ('index.html','LICENSE','README.md') and not relative.startswith(('src/','public/')):
            return self.reply(404,{'error':'Not found.'})
        target=(ROOT/relative).resolve()
        if not target.is_relative_to(ROOT) or not target.is_file():
            return self.reply(404,{'error':'Not found.'})
        kind={'.mjs':'text/javascript','.svg':'image/svg+xml'}.get(target.suffix) or mimetypes.guess_type(str(target))[0] or 'application/octet-stream'
        return self.reply(200,target.read_bytes(),kind)

    def do_POST(self):
        origin=self.headers.get('Origin')
        allowed=('http://127.0.0.1:%s'%self.server.server_port,'http://localhost:%s'%self.server.server_port)
        if not self.valid_host() or (origin and origin not in allowed) or not secrets.compare_digest(self.headers.get('X-Gourgen-Token',''),self.server.token):
            return self.reply(403,{'error':'This request is not from the local Gourgen application.'})
        try:
            length=int(self.headers.get('Content-Length','0'))
            if not 0<length<=MAX_BODY:
                return self.reply(413,{'error':'The request exceeds the 192 MB limit.'})
            body=self.rfile.read(length)
            path=urlparse(self.path).path
            with ENGINE_LOCK:
                if path=='/api/import/pdf':
                    page_header=self.headers.get('X-Gourgen-Page')
                    page=int(page_header) if page_header is not None else None
                    return self.reply(200,inspect_pdf(body,page))
                if path=='/api/prepare/pdf-fonts':
                    return self.reply(200,{'fonts':prepare_saved_pdf_fonts(json.loads(body)['fonts'])})
                if path=='/api/export':
                    data,kind,warnings=render_export(json.loads(body))
                    return self.reply(200,{'data':base64.b64encode(data).decode(),'mime':kind,'warnings':warnings})
            return self.reply(404,{'error':'Not found.'})
        except (ValueError,KeyError,RuntimeError,TypeError) as exc:
            return self.reply(400,{'error':str(exc)[:1000]})
        except Exception as exc:
            return self.reply(500,{'error':'Conversion failed: '+str(exc)[:500]})


def create_server(port=0, verbose=False, native=False):
    server=ThreadingHTTPServer(('127.0.0.1',port),Handler)
    server.token=secrets.token_urlsafe(32)
    server.verbose=verbose
    server.native=native
    server.daemon_threads=True
    return server


if __name__=='__main__':
    parser=argparse.ArgumentParser(description='Run Gourgen locally')
    parser.add_argument('--port',type=int,default=4873)
    parser.add_argument('--verbose',action='store_true')
    args=parser.parse_args()
    server=create_server(args.port,args.verbose)
    print('Gourgen: http://127.0.0.1:%s'%server.server_port,flush=True)
    try: server.serve_forever()
    except KeyboardInterrupt: pass
    finally: server.server_close()
