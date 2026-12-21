"""Check the built Riri contest package. Requires Android build-tools and Java."""
from hashlib import sha256
import json
import os
from pathlib import Path
import re
from shutil import which
import subprocess
import sys
from zipfile import ZipFile

web = Path(__file__).resolve().parents[1]
apk = Path(sys.argv[1]) if len(sys.argv) > 1 else web / 'android/app/build/outputs/apk/contest/debug/app-contest-debug.apk'
sdk = Path(os.environ.get('ANDROID_HOME') or os.environ['ANDROID_SDK_ROOT'])
builds = [x for x in (sdk/'build-tools').iterdir() if re.fullmatch(r'\d+\.\d+\.\d+', x.name)]
tools = max(builds, key=lambda x: tuple(map(int, x.name.split('.'))))
java = Path(os.environ['JAVA_HOME'])/'bin'/'java' if os.environ.get('JAVA_HOME') else which('java')
aapt = tools / ('aapt.exe' if os.name == 'nt' else 'aapt')

def run(*args):
    return subprocess.run(args, check=True, text=True, encoding='utf-8', errors='replace', capture_output=True).stdout

signing = run(java, '-jar', tools/'lib'/'apksigner.jar', 'verify', '--verbose', apk)
assert 'Verified using v2 scheme (APK Signature Scheme v2): true' in signing, signing
badging = run(aapt, 'dump', 'badging', apk)
assert "package: name='org.guideagent.web.contest'" in badging
assert "application: label='Riri'" in badging
assert "launchable-activity: name='org.guideagent.web.MainActivity'" in badging
allowed = {'android.permission.' + x for x in [
    'INTERNET', 'CAMERA', 'RECORD_AUDIO', 'MODIFY_AUDIO_SETTINGS',
    'ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION', 'VIBRATE'
]}
allowed.add('org.guideagent.web.contest.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION')
actual = set(re.findall(r"uses-permission[^:]*: name='([^']+)'", badging))
assert not actual - allowed, 'Unexpected permission: ' + str(actual - allowed)
manifest = run(aapt, 'dump', 'xmltree', apk, 'AndroidManifest.xml')
assert 'android.intent.action.VIEW' not in manifest
assert not re.search('android:scheme|android.intent.category.BROWSABLE', manifest)
assert 'android.intent.category.LAUNCHER' in manifest

with ZipFile(apk) as z:
    assert z.testzip() is None, 'APK member CRC mismatch'
    plugins = [p['pkg'] for p in json.loads(z.read('assets/capacitor.plugins.json'))]
    assert sorted(plugins) == ['@capacitor-community/speech-recognition','@capacitor-community/text-to-speech','@capacitor/filesystem']
    config = json.loads(z.read('assets/capacitor.config.json'))
    assert config['appId'] == 'org.guideagent.web.contest'
    assert not config.get('server', {}).get('url')
    assert config['android']['loggingBehavior'] == 'none'
    files = z.namelist()
    dex = [f for f in files if f.endswith('.dex')]
    js = [f for f in files if f.startswith('assets/public/assets/') and f.endswith('.js')]
    assert js and dex
    sample = False
    for f in js + dex:
        content = z.read(f)
        assert not re.search(rb'UpiPlugin|upi://|handOverToUpi|SharePlugin|android\.permission\.(?:CALL_PHONE|SEND_SMS)',content,re.I), f
        if f in js:
            assert not re.search(rb'["\x27\x60](?:sms:|tel:|mailto:|whatsapp:|intent:|https?://wa\.me/)',content,re.I), f
            sample |= b'RIRI:DEMO:SHARMA' in content
    assert sample, 'Practice QR marker missing'
    inv = json.loads(z.read('assets/public/asset-inventory.json'))
    assert inv and 'models/yamnet.tflite' in inv
    for name, info in inv.items():
        assert sha256(z.read('assets/public/' + name)).hexdigest() == info['sha256'],name
    print('Riri contest package verified. Permissions within allowlist, APK v2 signature verified.')
    print(f'{len(inv)} asset hashes, {len(dex)} DEX files, {len(js)} JavaScript bundles, {len(plugins)} allowed plugins.')
print('SHA-256',sha256(apk.read_bytes()).hexdigest())
