function originalReviewPresentation(capture,review,originals) {
  originals.validateReview(review);
  const order=capture.original.screens.map(({id,name})=>({id,name}));
  if (order.length!==review.screenIds.length || order.some(({id},index)=>id!==review.screenIds[index]))
    throw Error('TEXT_REVIEWER_RESPONSE_INVALID');
  const ids=new Set(order.map(({id})=>id));
  const previous=capture.original.previous;
  const validRun=run=>Number.isSafeInteger(run) && run>=1;
  const nestedRun=previous?.state?.apolloReviewV3?.run;
  const savedRun=validRun(nestedRun) ? nestedRun : previous?.state?.run;
  if (review.verdict!=='stopped' && previous?.screens?.length===ids.size && previous.screens.every(id=>ids.has(id)) &&
      validRun(savedRun) && review.run!==savedRun+1)
    throw Error('TEXT_REVIEWER_RESPONSE_INVALID');
  const transitions=capture.original.edges.filter(edge=>edge.source==='prototype' &&
    ids.has(edge.from) && ids.has(edge.to) && edge.from!==edge.to).map(({from,to,via})=>({from,to,via}));
  return {view:{review,order,transitions},csv:originals.reviewCsv(review)};
}

module.exports={originalReviewPresentation};
