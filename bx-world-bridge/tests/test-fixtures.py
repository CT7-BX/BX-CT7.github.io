"""Synthetic format fixtures only; these are not playable Minecraft worlds."""
import json, struct, zipfile
from pathlib import Path

out = Path(__file__).parent / 'test-data'
out.mkdir(exist_ok=True)
def s(text):
    b=text.encode(); return struct.pack('<H',len(b))+b
def level(version=(1,21,80), name='Teste de transferência'):
    payload = b'\x0a'+s('')+b'\x08'+s('LevelName')+s(name)
    payload += b'\x09'+s('lastOpenedWithVersion')+b'\x03'+struct.pack('<i',5)+struct.pack('<5i',*version,0,0)
    payload += b'\x00'
    return struct.pack('<II',10,len(payload))+payload
def sfo(title='CUSA00265'):
    fields={'TITLE_ID':title,'SAVEDATA_DIRECTORY':'BedrockWorldabc123XYZ0@P1','SUBTITLE':'Teste BX'}
    keys=bytearray(); values=bytearray(); entries=bytearray()
    for key,val in fields.items():
        raw=val.encode()+b'\0'; cap=128
        entries+=struct.pack('<HHIII',len(keys),0x204,len(raw),cap,len(values))
        keys+=key.encode()+b'\0';values+=raw+b'\0'*(cap-len(raw))
    kt=20+len(entries);dt=kt+len(keys)
    return b'\0PSF'+struct.pack('<4I',0x101,kt,dt,len(fields))+entries+keys+values
def archive(name, files, compression=zipfile.ZIP_DEFLATED):
    with zipfile.ZipFile(out/name,'w',compression=compression) as z:
        for path, data in files.items(): z.writestr(path,data)
world={'level.dat':level(),'levelname.txt':'Teste de transferência'.encode(),'db/CURRENT':b'MANIFEST-000001\n','db/MANIFEST-000001':b'synthetic manifest','db/000002.ldb':b'synthetic fixture NOT a playable table'+bytes.fromhex('57fb808b247547db'),'behavior_packs/test/manifest.json':b'{"included":true}','world_behavior_packs.json':b'[{"pack_id":"synthetic","version":[1,0,0]}]'}
prefix='PS4/APOLLO/00000001_CUSA00265_BedrockWorldabc123XYZ0@P1/'
save={prefix+'level.dat':level(),prefix+'db/CURRENT':b'old database',prefix+'sce_sys/param.sfo':sfo(),prefix+'sce_sys/keystone':bytes(range(32)),prefix+'sce_sys/icon0.png':b'synthetic icon'}
archive('world.mcworld',world)
archive('explicit-dirs.mcworld',{'db/':b'',**world})
archive('console-backup.zip',{**world,**{k[len(prefix):]:v for k,v in save.items() if k.startswith(prefix+'sce_sys/')}})
archive('save.zip',save)
archive('template.zip',{**{k[len(prefix):]:v for k,v in save.items() if k==prefix+'level.dat' or k.startswith(prefix+'sce_sys/')},'bx-model-layout.txt':b'world/level.dat_old'})
archive('nested.mcworld',{'nested/world/'+k:v for k,v in world.items()})
archive('newer.mcworld',{**world,'level.dat':level((1,22,0))})
archive('wrong-cusa.zip',{**save,prefix+'sce_sys/param.sfo':sfo('CUSA00744')})
archive('encrypted-style.zip',{'PS4/SAVEDATA/account/CUSA00265/BedrockWorldabc':b'encrypted save'})
archive('bad-path.zip',{**world,'../bad':b'bad'})
archive('bad-db.mcworld',{**world,'db/000002.ldb':b'bad table footer'})
archive('missing-manifest.mcworld',{k:v for k,v in world.items() if k!='db/MANIFEST-000001'})
archive('two-worlds.mcworld',{**world,**{'other/'+k:v for k,v in world.items()}})
archive('stored.mcworld',world,zipfile.ZIP_STORED)
damaged=bytearray((out/'stored.mcworld').read_bytes()); where=damaged.find(b'Teste de transfer');damaged[where]^=1
(out/'bad-crc.mcworld').write_bytes(damaged)
(out/'expected.json').write_text(json.dumps({'prefix':prefix,'worldFiles':list(world),'saveId':'BedrockWorldabc123XYZ0@P1'}))
print('Synthetic format fixtures created; not playable worlds.')

