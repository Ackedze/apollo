const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const esbuild = require('esbuild');
const {taskPassportEditorial} = require('./scripts/task-passport-editorial.cjs');
const {editorialMvp} = require('./scripts/editorial-mvp.cjs');
const runNode = require('node:util').promisify(require('node:child_process').execFile);

const root = __dirname;
const repository = path.resolve(root, "./");
const coreRoot = path.join(repository, "./packages/component-contract-core");
const runtimePath = path.join(coreRoot, "./src/runtime.ts");
const dependenciesPath = path.join(coreRoot, "./src/component-dependencies.ts");
const representationPath = path.join(coreRoot, "./src/representation-evidence.ts");
const collectionsPath = path.join(coreRoot, "./src/member-collections.ts");
const compilerPath = path.join(coreRoot, "./src/compiler.ts");
const importerPath = path.join(coreRoot, "./src/importer.ts");
const zipPath = path.join(coreRoot, "./src/zip.ts");
const enginePath = path.join(coreRoot, "./predicate/index.js");
const registryPath = path.join(coreRoot, "./schemas/apollo-predicate-capabilities.v1.json");

const aliases = {
  '@apollo/component-contract-runtime': runtimePath,
  '@apollo/component-contract-dependencies': dependenciesPath,
  '@apollo/representation-evidence': representationPath,
  '@apollo/member-collections': collectionsPath,
  '@apollo/component-contract-compiler': compilerPath,
  '@apollo/component-contract-importer': importerPath,
  '@apollo/component-contract-zip': zipPath,
  '@apollo/predicate-engine': enginePath,
};

// Resolve canonical files through esbuild's normal resolver so their nearest
// tsconfig applies consistently to both aliased and relative imports.
function runtimeBuildOptions(write = true) {
  return {
    absWorkingDir: root,
    entryPoints: ['src/runtime.js'],
    outfile: path.join(root, "./dist/runtime.cjs"),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: ['node18'],
    metafile: true,
    alias: aliases,
    write,
  };
}

async function build() {
  const glassur = process.argv.includes('--glassur');
  const passport = taskPassportEditorial(root,!glassur);
  const profile=require('./scripts/glassur-build-profile.cjs').glassurBuildProfile(root,glassur);
  const mvp = glassur ? null : editorialMvp(root, profile.endpoint);
  await Promise.all(['component-contract-core/build.js', 'generation-core/build.js', 'pattern-core/build.cjs'].map(script =>
    runNode(process.execPath, [path.join(root, 'packages', script)], { cwd: root })));
  for (const file of [runtimePath, enginePath, registryPath]) {
    if (!fs.existsSync(file)) {
      throw new Error(`Shared runtime source is missing: ${file}. See README.md.`);
    }
  }
  const dist = profile.directory;
  fs.mkdirSync(dist, { recursive: true });
  const result = await esbuild.build(Object.assign(runtimeBuildOptions(),{outfile:path.join(dist,'runtime.cjs')}));
  const auditPreparation=await esbuild.build({absWorkingDir:root,entryPoints:['src/v3-audit/data-preparation.ts'],outfile:path.join(dist,'v3-audit-preparation.cjs'),bundle:true,platform:'node',format:'cjs',target:['node18'],metafile:true});
  if(process.env.APOLLO_AGENT_NATIVE_SCOPE_PATH||process.env.APOLLO_NATIVE_DIAGNOSTIC_INPUTS_PATH)throw Error('LEGACY_GENERATION_BUILD_CONFIGURATION_RETIRED');
  const agentScope=null,agentScopeInput=null;
  const agentProtocol=await esbuild.build({absWorkingDir:root,entryPoints:["src/generation/agent/protocol.js"],outfile:path.join(dist,'agent-protocol.cjs'),bundle:true,platform:'node',format:'cjs',target:['node18'],alias:aliases,metafile:true});
  const agentFigmaProtocol=await esbuild.build({absWorkingDir:root,entryPoints:["src/generation/agent/figma/protocol.js"],outfile:path.join(dist,'agent-figma-protocol.cjs'),bundle:true,platform:'node',format:'cjs',target:['node18'],alias:aliases,metafile:true});
  const agentFigmaPostconditions=await esbuild.build({absWorkingDir:root,entryPoints:["src/generation/agent/figma/postconditions.js"],outfile:path.join(dist,'agent-figma-postconditions.cjs'),bundle:true,platform:'node',format:'cjs',target:['node18'],alias:aliases,metafile:true});
  fs.writeFileSync(path.join(dist,'agent-figma-provider-descriptor.json'),JSON.stringify({schemaVersion:'apollo.agent-figma-provider-descriptor.v1',sourceHash:require(path.join(dist,'agent-figma-postconditions.cjs')).SOURCE_HASH,protocol:'agent-figma-protocol.cjs',postconditions:'agent-figma-postconditions.cjs',observation:'apollo.agent-figma-observation.v3',snapshot:'apollo.agent-figma-run-snapshot.v3',Ready:false},null,2)+'\n');
  const diagnosticInputs = null;
  fs.writeFileSync(path.join(dist, 'native-diagnostic-inputs.json'), JSON.stringify(diagnosticInputs, null, 2) + '\n');
  const mainOptions = {
    absWorkingDir: root, entryPoints: ['src/code.ts'], outfile: path.join(dist, 'code.js'),
    bundle: true, platform: 'browser', format: 'iife', target: ['es2017'],
    supported: { 'object-rest-spread': false }, alias: aliases, metafile: true,
    plugins: profile.plugins.concat(passport ? [passport.plugin] : [], mvp ? [mvp.plugin] : []),
    ...(mvp ? { charset: 'utf8', minifyWhitespace: true, minifySyntax: true } : {}),
    define: { __APOLLO_EDITORIAL_MVP__: String(!!mvp), __APOLLO_AGENT_NATIVE_SCOPE__: JSON.stringify(agentScope), __APOLLO_NATIVE_DIAGNOSTIC_INPUTS__: JSON.stringify(diagnosticInputs), __APOLLO_NATIVE_BUILD_INPUTS_SHA__: '"pending"' },
  };
  const main = await esbuild.build(Object.assign({}, mainOptions, { write: false }));
  // Collect actual UI dependencies before sealing the build hash; the UI build uses that seal later.
  const uiOptions = {absWorkingDir: root, entryPoints: ['src/ui.js'], outfile: path.join(dist, 'ui.js'), loader: { '.module.css': 'local-css', '.svg': 'dataurl' }, bundle: true, platform: 'browser', format: 'iife', target: ['es2020'], write: false, alias: aliases, metafile: true, plugins:profile.plugins, define: {'process.env.NODE_ENV': '"production"', __APOLLO_EDITORIAL_MVP__: String(!!mvp), __APOLLO_PLUGIN_VERSION__: JSON.stringify(require('./package.json').version), __APOLLO_STATIC_REVIEW_BUILD_INPUTS_SHA__: '"pending"'}};
  uiOptions.loader['.gz'] = 'binary';
  uiOptions.define.__APOLLO_BUNDLED_AUDIT__ = String(!glassur);
  const uiInputs = await esbuild.build(uiOptions);
  const readPortInputs = ['build.js','scripts/task-passport-editorial.cjs','scripts/glassur-build-profile.cjs','manifest.json','src/ui.html','src/design-check/tsconfig.json','tsconfig.json','package.json','instructions/landing/figma-workflow.md','instructions/agent-generation/figma-owned-mapping.json','node_modules/react/package.json','node_modules/react-dom/package.json','node_modules/scheduler/package.json'];
  if (mvp) readPortInputs.push('scripts/editorial-mvp.cjs', 'package-lock.json', 'node_modules/pako/package.json', ...mvp.files);
  readPortInputs.push('src/skills/shared/assets.json');
  const inlinedInputs = new Set(['<define:__APOLLO_NATIVE_DIAGNOSTIC_INPUTS__>', '<define:__APOLLO_AGENT_NATIVE_SCOPE__>']);
  if (Object.keys(main.metafile.inputs).concat(Object.keys(uiInputs.metafile.inputs)).some(file => path.basename(file) === 'athena-audit.json')) {
    throw new Error('Raw Athena JSON must not be bundled into the Figma plugin.');
  }
  const inputs = Array.from(new Set(Object.keys(result.metafile.inputs).concat(Object.keys(main.metafile.inputs), Object.keys(uiInputs.metafile.inputs),Object.keys(auditPreparation.metafile.inputs),Object.keys(agentProtocol.metafile.inputs),Object.keys(agentFigmaProtocol.metafile.inputs),Object.keys(agentFigmaPostconditions.metafile.inputs),readPortInputs))).filter(input => !inlinedInputs.has(input) && !input.startsWith('editorial-mvp:')).sort().map((input) => {
    const absolutePath = path.resolve(root, input);
    if (path.relative(repository, absolutePath).startsWith('..')) {
      throw new Error(`Build reads code outside the Apollo repository: ${input}`);
    }
    const bytes = fs.readFileSync(absolutePath);
    return {
      path: path.relative(repository, absolutePath),
      sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
    };
  });
  if (!glassur) {
    const { files } = require('./src/v3-audit/static-data.json');
    for (const name of ['athena-audit.json', 'liquid-glass-registry.json']) {
      const file = 'src/v3-audit/public/' + name + '.gz';
      if (inputs.find(input => input.path === file)?.sha256 !== files[name].gzipSha256) {
        throw new Error('Missing or mismatched public audit asset: ' + file);
      }
    }
  }
  const buildInputs = JSON.stringify({
    documentType: 'apollo-v4-local-build-inputs',
    taskPassportEditorial:passport?.inputs || null,
    ...(mvp ? { editorialMvp: mvp.pins } : {}),
    localProfile:profile.manifest?{name:profile.manifest.name,endpoint:profile.endpoint}:null,
    runtimeVersion: JSON.parse(fs.readFileSync(path.join(coreRoot, "./package.json"))).version,
    profileVersion: require(path.join(dist, 'runtime.cjs')).RUNTIME_VERSION,
    agentNativeScopeInput:agentScopeInput,
    nativeDiagnosticInputsHash: require(path.join(dist, 'runtime.cjs')).contractHash(diagnosticInputs),
    inputs,
  }, null, 2) + '\n';
  const buildInputsHash = crypto.createHash('sha256').update(buildInputs).digest('hex');
  mainOptions.define.__APOLLO_NATIVE_BUILD_INPUTS_SHA__ = JSON.stringify(buildInputsHash);
  const mainFile = (await esbuild.build(Object.assign({}, mainOptions, { write: false }))).outputFiles[0];
  // Repository VM checks insert probes before this outer IIFE terminator.
  const code = mvp ? Buffer.from(mainFile.text.replace(/\}\)\(\);\s*$/, '\n})();\n')) : mainFile.contents;
  uiOptions.define.__APOLLO_STATIC_REVIEW_BUILD_INPUTS_SHA__ = JSON.stringify(buildInputsHash);
  const ui = await esbuild.build(uiOptions);
  const bundledUiScript = ui.outputFiles.find(file => file.path.endsWith('.js')).text;
  // Apollo's host stylesheet matches shared controls by their generated CSS module class names.
  const uiScript = mvp ? (await esbuild.transform(bundledUiScript, {
    loader: 'js', target: uiOptions.target, charset: 'utf8', minify: true, keepNames: true,
  })).code : bundledUiScript;
  const html = fs.readFileSync(path.join(root, "./src/ui.html"), 'utf8')
    .replace('__APOLLO_UI_CSS__', () => ui.outputFiles.find(file => file.path.endsWith('.css')).text.replace(/<\/style/gi, '<\\/style'))
    .replace('__APOLLO_LOADING_MASCOT__', () => require('./src/skills/shared/assets.json')['mascot-neutral'])
    .replace('__APOLLO_UI__', () => uiScript.replace(/<\/script/gi, '<\\/script'))
    .replace('</body>', () => (mvp?.asset || '') + '</body>');
  const pluginBytes = code.length + Buffer.byteLength(html);
  if (pluginBytes > 15_000_000) throw new Error(`Figma plugin is ${pluginBytes} bytes. The size limit is 15 MB.`);
  fs.writeFileSync(path.join(dist, 'code.js'), code);
  fs.writeFileSync(path.join(dist, 'ui.html'), html);
  fs.writeFileSync(path.join(dist, 'build-inputs.json'), buildInputs);
  if(profile.manifest){
    if(html.includes('http://localhost:3001')||Buffer.from(code).includes(Buffer.from('http://localhost:3001')))throw Error('GLASSUR_PRODUCTION_ENDPOINT_RETAINED');
    fs.writeFileSync(path.join(dist,'manifest.json'),JSON.stringify(profile.manifest,null,2)+'\n');
  }
  console.log(profile.manifest?'Apollo (Глазурь) built for localhost:3002.':'Apollo built from the shared ComponentContract core.');
}

module.exports = { runtimeBuildOptions };
if (require.main === module) build().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
