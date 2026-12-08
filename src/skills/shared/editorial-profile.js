const ORIGINALS_REVISION='4cb3f68445ee9c88cb4ace39d4a59342fb4321cc';
const PASSPORT_V07_REVISION='6fbc72aaa2c5d774c0656d3308db91a0d50918cf';
const REVIEWER_CURRENT_REVISION='065642a18869c3cde74f75c60199060d8428bb7b';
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
const reviewerCurrentScripts={
  'collect_review.js':'6565a4a0fa65fb9ed49a27d7fcacf624f3540cb714f2b58b4c136bcdd723eab1',
  'render_review.js':'a103208d7c6ea294c665ef3135e1a8b1f52d22cb68d6b91b7a9e96a7378acbf4',
};
const reviewerCurrentCapability={packageId:'text-reviewer-visual',
  visualInputSha256:'907243e70e4c01799bbe4f4c9af2919bb8f6afafdefa2ccd3a6be6f371db58c2',
  checkerSha256:'55de5e2ea1bd69bc20f3c9f919cd87eacac8e6db5e3a39fbe673990131f62d73'};
const profiles={
  'apollo.task-passport.v3':['0.6.0',ORIGINALS_REVISION,originalScripts,'task-passport','collect_flow.js','render_passport.js'],
  'apollo.task-passport.v4':['0.7.0',PASSPORT_V07_REVISION,passportV07Scripts,'task-passport','collect_flow.js','render_passport.js'],
  'apollo.text-reviewer.v3':['0.5.0',ORIGINALS_REVISION,originalScripts,'text-reviewer','collect_review.js','render_review.js'],
};

function originalProfile(status,schemaVersion) {
  if (!Array.isArray(status?.schemaVersions) || !status.schemaVersions.includes(schemaVersion) ||
      !Array.isArray(status.originals)) return null;
  const advertised=status.originals.filter(item=>item?.schemaVersion===schemaVersion);
  if (advertised.length!==1) return null;
  const [profile]=advertised;
  if (schemaVersion==='apollo.text-reviewer.v4') {
    return profile.skillVersion==='0.6.0' && profile.originalRevision===REVIEWER_CURRENT_REVISION &&
      profile.collectorSha256===reviewerCurrentScripts['collect_review.js'] &&
      profile.rendererSha256===reviewerCurrentScripts['render_review.js'] &&
      Object.entries(reviewerCurrentCapability).every(([key,value])=>profile[key]===value) ? profile : null;
  }
  if (!profiles[schemaVersion]) return null;
  const [version,revision,pins,skill,collector,renderer]=profiles[schemaVersion];
  if (profile.skillVersion!==version || profile.originalRevision!==revision ||
      profile.collectorSha256!==pins[skill+'/scripts/'+collector] ||
      profile.rendererSha256!==pins[skill+'/scripts/'+renderer]) return null;
  return profile;
}

function sameOriginalProfile(profile,run) {
  return run?.schemaVersion===profile.schemaVersion &&
    (run.skillVersion ?? run.editorialDiagnostics?.skillVersion)===profile.skillVersion &&
    (run.originalRevision===profile.originalRevision || profile.schemaVersion!=='apollo.text-reviewer.v4' && run.originalRevision==null) &&
    (run.editorialDiagnostics?.skillRevision==null || run.editorialDiagnostics.skillRevision===profile.originalRevision);
}

module.exports={ORIGINALS_REVISION,PASSPORT_V07_REVISION,REVIEWER_CURRENT_REVISION,originalScripts,passportV07Scripts,
  reviewerCurrentScripts,originalProfile,sameOriginalProfile};
