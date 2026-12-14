from pathlib import Path
import tempfile
import json
import subprocess
import struct
import os
root = Path('extension').resolve()
with tempfile.TemporaryDirectory() as home:
    def request(obj):
        data = json.dumps(obj).encode()
        raw = subprocess.check_output(['dist/tabby.exe'],input=struct.pack('<I',len(data))+data,env=dict(os.environ,LOCALAPPDATA=home))
        assert int.from_bytes(raw[:4],'little')==len(raw)-4
        return json.loads(raw[4:])
    assert not request({}).get('routes')
    folder = Path(home)/'TabbyVPN'/'Routes'
    folder.mkdir(parents=True)
    (folder/'se-sto-wg-001.conf').write_text('invalid')
    routes=request({})
    assert routes['routes']==['se-sto-wg-001']
    assert 'error' in request(dict(url='https://example.com',route=routes['routes'][0]))
    assert routes['companion']==json.loads((root/'manifest.json').read_text())['version']
print('Helper framing and version checks passed')
