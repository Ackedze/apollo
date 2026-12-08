function originalReviewPresentation(capture,review,originals,visual=null) {
  const previous=capture.original.previous;
  const validRun=run=>Number.isSafeInteger(run) && run>=1;
  const nestedRun=previous?.state?.apolloReviewV3?.run;
  let savedRun=validRun(nestedRun) ? nestedRun : previous?.state?.run;
  if (visual) {
    const {renderInput,images}=visual;
    const projected=JSON.parse(renderInput);
    const facts=projected?.visualEvidence;
    const orderedJson=value=>JSON.stringify(value,(_key,item)=>item && typeof item==='object' && !Array.isArray(item) ?
      Object.fromEntries(Object.keys(item).sort().map(key=>[key,item[key]])) : item);
    if (orderedJson(projected?.state)!==orderedJson(previous?.state || {}) ||
        facts?.sectionImageAvailable!==!!images.sectionImage.image ||
        !Array.isArray(facts.screens) || facts.screens.length!==images.screenshots.length ||
        facts.screens.some((row,index)=>row.id!==images.screenshots[index].screenId ||
          row.imageAvailable!==!!images.screenshots[index].image ||
          row.name!==capture.original.screens[index].name)) throw Error('TEXT_REVIEWER_RESPONSE_INVALID');
    originals.decideAndReconcile(projected);
    if (orderedJson(projected)!==orderedJson(review)) throw Error('TEXT_REVIEWER_RESPONSE_INVALID');
    const items=Array.isArray(previous?.state?.items) ? previous.state.items : [];
    const runs=[nestedRun,savedRun,previous?.state?.run,previous?.state?.apolloReviewV4?.run,...items.map(item=>item.lastRun)];
    savedRun=runs.reduce((max,run)=>validRun(run) ? Math.max(max,run) : max,0);
    if (review.run!==savedRun+1 || review.screens.some((row,index)=>row.name!==capture.original.screens[index]?.name))
      throw Error('TEXT_REVIEWER_RESPONSE_INVALID');
  }
  originals.validateReview(review);
  const order=capture.original.screens.map(({id,name})=>({id,name}));
  if (order.length!==review.screenIds.length || order.some(({id},index)=>id!==review.screenIds[index]))
    throw Error('TEXT_REVIEWER_RESPONSE_INVALID');
  const ids=new Set(order.map(({id})=>id));
  if (review.verdict!=='stopped' && previous?.screens?.length===ids.size && previous.screens.every(id=>ids.has(id)) &&
      validRun(savedRun) && review.run!==savedRun+1)
    throw Error('TEXT_REVIEWER_RESPONSE_INVALID');
  const transitions=capture.original.edges.filter(edge=>edge.source==='prototype' &&
    ids.has(edge.from) && ids.has(edge.to) && edge.from!==edge.to).map(({from,to,via})=>({from,to,via}));
  const view={review,order,transitions};
  if (visual) {
    const {sectionImage,screenshots}=visual.images;
    view.imageLimitations=[sectionImage.reason,...screenshots.map((row,index)=>row.reason &&
      `${order[index].name} · ${row.reason}`)].filter(Boolean);
  }
  return {view,csv:originals.reviewCsv(review)};
}

module.exports={originalReviewPresentation};
