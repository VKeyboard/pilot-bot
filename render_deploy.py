import json, urllib.request, sys

RK = open('/tmp/render.key').read().strip()
OWNER = 'tea-dc0o1u8m7kps73e3l7kg'
def rd(p): return open(p).read().strip()

env = [
    {'key': 'TELEGRAM_TOKEN', 'value': rd('/home/sandbox/.vault/telegram-pilot112-bot-token-77ddf5/password')},
    {'key': 'GEMINI_KEY', 'value': rd('/home/sandbox/.vault/gemini-key-novis-build67-1df828/password')},
    {'key': 'GEMINI_KEY_2', 'value': rd('/home/sandbox/.vault/aiworlddomination-gemini-api-key-c62b03/password')},
    {'key': 'GROQ_KEY', 'value': rd('/home/sandbox/.vault/groq-api-key-db96a8/password')},
    {'key': 'OWNER_TG_ID', 'value': '8078620468'},
    {'key': 'WHATSAPP_NUMBER', 'value': '249125032366'},
    {'key': 'NEWS_CHANNEL', 'value': '@TechnologyWebsite'},
    {'key': 'DATA_DIR', 'value': '/data'},
    {'key': 'PORT', 'value': '10000'},
]

payload = {
    'type': 'web_service',
    'name': 'pilot-bot',
    'ownerId': OWNER,
    'repo': 'https://github.com/VKeyboard/pilot-bot',
    'branch': 'main',
    'autoDeploy': 'yes',
    'plan': 'free',
    'region': 'frankfurt',
    'serviceDetails': {
        'runtime': 'docker',
        'envSpecificDetails': {'dockerfilePath': './Dockerfile', 'dockerContext': './'},
        'healthCheckPath': '/health',
        'envVars': env,
        'autoDeployTrigger': 'commit',
    },
}

req = urllib.request.Request('https://api.render.com/v1/services',
                             data=json.dumps(payload).encode(),
                             headers={'Authorization': f'Bearer {RK}', 'Content-Type': 'application/json'},
                             method='POST')
try:
    r = urllib.request.urlopen(req, timeout=60)
    j = json.loads(r.read())
    svc = j.get('service', j)
    print('CREATED', svc.get('id'), svc.get('name'), svc.get('serviceDetails', {}).get('url') or svc.get('dashboardUrl'))
except urllib.error.HTTPError as e:
    print('HTTP', e.code)
    print(e.read().decode()[:1500])
