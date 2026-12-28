const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { deflateRawSync, gzipSync, gunzipSync } = require('node:zlib');

const { createEditorialMvpStatistics } = require('../src/skills/editorial-mvp/statistics');
const { adaptUxMain, adaptUxHtml } = require('./editorial-ux.cjs');

const upstream = 'src/skills/editorial-mvp/upstream';
const files = ['source.json', 'main.js', 'ui.html.gz'].map(name => `${upstream}/${name}`)
  .concat('src/skills/editorial-mvp/statistics.js', 'scripts/editorial-ux.cjs');
const revision = '2e91eb6f3299ac3c8d2de4584cda04ae6085603d';
const alphabet = Array.from({ length: 94 }, (_, i) => String.fromCharCode(33 + i))
  .filter(char => !'"\'&<>`\\'.includes(char)).slice(0, 85).join('');

function checked(buffer, length, hash) {
  if (buffer.length !== length || createHash('sha256').update(buffer).digest('hex') !== hash) {
    throw Error('Editorial MVP artifact does not match its source receipt');
  }
  return buffer;
}

function replaceOnce(source, before, after) {
  if (source.indexOf(before) < 0 || source.indexOf(before) !== source.lastIndexOf(before)) {
    throw Error(`Editorial MVP integration point changed: ${before}`);
  }
  return source.replace(before, () => after);
}

function adaptHtml(html, endpoint) {
  let source = replaceOnce(html, 'var HELPER_URL = "http://localhost:47811";',
    `var HELPER_URL = ${JSON.stringify(`${endpoint}/editorial-mvp`)};`);
  // The Apollo dialog supplies the backdrop and the window. Keep the approved content inside it.
  source = replaceOnce(source, '</style>', `  /* Apollo owns the outer modal. */
  html, body, #app { height: 100%; }
  body { background: transparent; }
  .skill-home { display: none; }
  .skill-dialog[open] { position: static; margin: 0; width: 100%; height: 100%; border-radius: 0; }
</style>`);
  source = replaceOnce(source,
    'if (typeof skillDialog.showModal === "function") skillDialog.showModal();\n        else skillDialog.setAttribute("open", "");',
    'skillDialog.setAttribute("open", "");');
  const receive = 'window.addEventListener("message", (event) => {';
  source = replaceOnce(source, receive, `${receive}\n      if (event.source !== parent) return;`);
  source = replaceOnce(source, '  function update(patch) {\n    state = Object.assign({}, state, patch);', `  const observeApolloStatistics = (${createEditorialMvpStatistics.toString()})(message => {
    parent.postMessage({ apolloEditorialStatistics: message }, '*');
  });
  function update(patch) {
    const previous = state;
    state = Object.assign({}, state, patch);
    const collecting = state.ux.busy === 'collect';
    if (collecting !== (previous.ux.busy === 'collect')) uxProgress.collecting(collecting);
    try { observeApolloStatistics(previous, state); } catch (_) {}`);
  const label = '  var uxLabel =';
  source = replaceOnce(source, label, `  // Apollo Proxy owns the model. Refresh once on an authored workflow start.
  let refreshingModel = false;
  for (const action of ['startUxCheck', 'startPassport', 'startReview']) {
    const start = actions[action];
    actions[action] = async () => {
      if (refreshingModel) return;
      const { skill, step } = state;
      refreshingModel = true;
      try {
        const status = await helper.status();
        if (state.skill !== skill || state.step !== step) return;
        if (!status.ok) {
          updateUx({ helper: 'down', status: null, helperMessage: status.message });
          return;
        }
        updateUx({ helper: 'ok', status: status.value, model: status.value.model });
        start();
      } finally {
        refreshingModel = false;
      }
    };
  }
${label}`);
  const ready = '  onPluginMessage(handlePluginMessage);\n  render();';
  source = adaptUxHtml(source, replaceOnce);
  return replaceOnce(source, ready, `${ready}
  const restart = actions.restart;
  actions.restart = () => {
    restart();
    parent.postMessage({ apolloEditorialClose: true }, '*');
  };
  let skillChosen = false;
  function readApolloAction(event) {
    if (event.source !== parent) return;
    if (event.data?.apolloEditorialDismiss === true) {
      dismissSkill();
      return;
    }
    if (skillChosen || !['ux-writer', 'task-passport', 'text-reviewer'].includes(event.data?.apolloEditorialSkill)) return;
    skillChosen = true;
    actions.chooseSkill(event.data.apolloEditorialSkill);
    if (event.data.apolloEditorialSkill === 'ux-writer') prepareUxOcr();
  }
  window.addEventListener('message', readApolloAction);
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault();
      dismissSkill();
    }
  });
  parent.postMessage({ apolloEditorialReady: true }, '*');`);
}

// Five printable digits per four bytes. The alphabet cannot end the inert HTML element.
function encodeAsset(bytes) {
  let encoded = '';
  for (let start = 0; start < bytes.length; start += 4) {
    let value = 0;
    for (let i = 0; i < 4; i++) value = value * 256 + (bytes[start + i] || 0);
    let group = '';
    for (let i = 0; i < 5; i++) {
      group = alphabet[value % 85] + group;
      value = Math.floor(value / 85);
    }
    encoded += group;
  }
  return encoded;
}

// Keep the authored HTML as the single source of both language files. Only the
// explicit export command writes assets for Proxy. Normal builds are read-only.
function editorialSource(root) {
  const [pinFile, , uiFile] = files.map(file => path.join(root, file));
  const pins = JSON.parse(fs.readFileSync(pinFile, 'utf8'));
  if (pins.repository !== 'nkichigin/figma-reviewer-mvp' || pins.revision !== revision) throw Error('Unexpected Editorial MVP source revision');
  const archive = checked(fs.readFileSync(uiFile), pins.ui.gzipBytes, pins.ui.gzipSha256);
  let html = checked(gunzipSync(archive), pins.ui.bytes, pins.ui.sha256).toString('utf8');
  const languages = {};
  const sha = data => createHash('sha256').update(data).digest('hex');
  for (const lang of ['rus','eng']) {
    const prefix = 'var '+lang+'_traineddata_default = __toBinary("';
    const start = html.indexOf(prefix) + prefix.length;
    const data = html.slice(start, html.indexOf('");', start));
    const gzip = Buffer.from(data, 'base64');
    if (gzip.toString('base64') !== data || !gunzipSync(gzip).length) throw Error('Invalid OCR '+lang);
    const id = lang+'-'+sha(gzip);
    languages[id] = data;
    const marker = '__APOLLO_OCR_'+id+'_'+gzip.length+'_'+sha(data)+'__';
    html = replaceOnce(html, prefix+data+'");', prefix+marker+'");');
  }
  return { pins, html, languages };
}

if (require.main === module) {
  const [action, dir] = process.argv.slice(2);
  if (action !== '--export-ocr' || !dir) throw Error('Expected --export-ocr <proxy-ocr-directory>');
  const { languages } = editorialSource(path.resolve(__dirname,'..'));
  fs.mkdirSync(dir,{recursive:true});
  for (const [id,data] of Object.entries(languages)) {
    const file = path.join(dir,id+'.json');
    const content = JSON.stringify(data)+'\n';
    if (!fs.existsSync(file)) fs.writeFileSync(file,content,{flag:'wx'});
    if (fs.readFileSync(file,'utf8') !== content) throw Error('OCR asset mismatch: '+id);
  }
}

function editorialMvp(root, endpoint) {
  const { pins, html } = editorialSource(root);
  const mainFile = path.join(root,files[1]);
  const originalMain = checked(fs.readFileSync(mainFile), pins.main.bytes, pins.main.sha256).toString('utf8');
  const main = replaceOnce(adaptUxMain(originalMain, replaceOnce), 'figma.ui.getPosition().canvasSpace, panelWidthPx)',
    'figma.ui.getPosition().canvasSpace, figma.ui.hostWidth ?? panelWidthPx)');
  const ui = gzipSync(adaptHtml(html, endpoint), { level: 9 });
  const asset = `<script id="apollo-editorial-mvp-asset" type="text/plain" data-bytes="${ui.length}" data-alphabet='${alphabet}'>${encodeAsset(ui)}</script>`;
  const catalogs = new Map();
  return {
    asset, files, pins,
    plugin: {
      name: 'apollo-editorial-mvp',
      setup(build) {
        build.onResolve({ filter: /^apollo-packed-reglyph:/ }, args => ({ path: args.path, namespace: 'editorial-mvp' }));
        build.onLoad({ filter: /[\\/]skills[\\/]editorial-mvp[\\/]original-main\.js$/ }, () => ({
          contents: `module.exports = function startEditorialMvp(figma, __html__) {\n${main}\n};`, loader: 'js',
        }));
        build.onLoad({ filter: /[\\/]skills[\\/]reglyph[\\/](default|services)\.json$/ }, args => {
          const name = `apollo-packed-reglyph:${path.basename(args.path)}`;
          if (!catalogs.has(name)) catalogs.set(name, deflateRawSync(fs.readFileSync(args.path), { level: 9 }));
          return { contents: `const data = require(${JSON.stringify(name)});\nmodule.exports = JSON.parse(require('pako/lib/inflate').inflateRaw(data, { to: 'string' }));`,
            loader: 'js', resolveDir: root };
        });
        build.onLoad({ filter: /^apollo-packed-reglyph:/, namespace: 'editorial-mvp' }, args => ({ contents: catalogs.get(args.path), loader: 'binary' }));
      },
    },
  };
}

module.exports = { editorialMvp, editorialSource };
