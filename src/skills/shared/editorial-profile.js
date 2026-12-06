const ORIGINALS_REVISION='4cb3f68445ee9c88cb4ace39d4a59342fb4321cc';
const PASSPORT_V07_REVISION='6fbc72aaa2c5d774c0656d3308db91a0d50918cf';
const originalScripts={
  'task-passport/scripts/collect_flow.js':'b1937a22167a1545cc2dc29c32865b587ca60de72a55d35494793cb449e1b17d',
  'task-passport/scripts/render_passport.js':'50043d61d3b5b66ba3385a1a0c23aa4656f494266337e1f161b1ac31e74d8163',
  'text-reviewer/scripts/collect_review.js':'31e75f525fb804fe800a83822447cd0a43a7b2e549929b191089a3009cb5e39a',
  'text-reviewer/scripts/render_review.js':'074efbc36c0455da06640fc42615203bc62b424fcedca235636696d19a56b7a3',
};
const passportV07Scripts={
  'task-passport/scripts/collect_flow.js':originalScripts['task-passport/scripts/collect_flow.js'],
  'task-passport/scripts/render_passport.js':'f83bc67fe31b3bc2182930c56ac1090fe0d2caa62094c180a08960c3b5659153',
};
const profiles={
  'apollo.task-passport.v3':['0.6.0',ORIGINALS_REVISION,originalScripts,'task-passport','collect_flow.js','render_passport.js'],
  'apollo.task-passport.v4':['0.7.0',PASSPORT_V07_REVISION,passportV07Scripts,'task-passport','collect_flow.js','render_passport.js'],
  'apollo.text-reviewer.v3':['0.5.0',ORIGINALS_REVISION,originalScripts,'text-reviewer','collect_review.js','render_review.js'],
};

function originalProfile(status,schemaVersion) {
  if (!Array.isArray(status?.schemaVersions) || !status.schemaVersions.includes(schemaVersion) ||
      !Array.isArray(status.originals) || !profiles[schemaVersion]) return null;
  const advertised=status.originals.filter(item=>item?.schemaVersion===schemaVersion);
  if (advertised.length!==1) return null;
  const [profile]=advertised;
  const [version,revision,pins,skill,collector,renderer]=profiles[schemaVersion];
  if (profile.skillVersion!==version || profile.originalRevision!==revision ||
      profile.collectorSha256!==pins[skill+'/scripts/'+collector] ||
      profile.rendererSha256!==pins[skill+'/scripts/'+renderer]) return null;
  return profile;
}

function sameOriginalProfile(profile,run) {
  return run?.schemaVersion===profile.schemaVersion &&
    (run.skillVersion ?? run.editorialDiagnostics?.skillVersion)===profile.skillVersion &&
    (run.originalRevision==null || run.originalRevision===profile.originalRevision) &&
    (run.editorialDiagnostics?.skillRevision==null || run.editorialDiagnostics.skillRevision===profile.originalRevision);
}

module.exports={ORIGINALS_REVISION,PASSPORT_V07_REVISION,originalScripts,passportV07Scripts,originalProfile,sameOriginalProfile};
