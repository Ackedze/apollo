/* Pure planning for the UI. No document mutations or replacement execution. */
const GlassyPlanning = (() => {
  const values = props => Object.fromEntries(Object.entries(props || {}).map(([k, v]) => [k, v && typeof v === 'object' && 'value' in v ? v.value : v]));
  function toggleState(source, properties) {
    const p=values(properties), modern=source.stateModel==='checked-view';
    const selected=p[modern?'Checked':'State'],enabled=p[modern?'View':'Enabled'];
    const yes=modern?'True':'On',no=modern?'False':'Off',active=modern?'Default':'Enabled';
    if(![yes,no].includes(selected)||![active,'Disabled'].includes(enabled))return null;
    return {selected:selected===yes,enabled:enabled===active};
  }
  const normalizeTabLabel = text => text.trim().replace(/\s+/g,' ').toLocaleLowerCase().replace(/ё/g,'е');
  const sameTabIcon = (a,b) => a.iconKey===b.iconKey || !!a.iconSetKey && a.iconSetKey===b.iconSetKey;
  function matchTab(selected,targets,preset,defaults=[]){
    if(!selected?.label||!selected.iconKey)return null;
    const label=normalizeTabLabel(selected.label);
    const fallback=defaults.find(rule=>rule.label===label&&(!rule.preset||rule.preset===preset)&&sameTabIcon(selected,rule));
    const matches=targets.map((tab,index)=>({tab,index})).filter(({tab})=>
      normalizeTabLabel(tab.label)===(fallback?normalizeTabLabel(fallback.targetLabel):label) && (fallback||sameTabIcon(selected,tab))
    );
    return matches.length===1?String(matches[0].index+1):null;
  }
  return { values, toggleState, matchTab };
})();
if (typeof module !== 'undefined') module.exports = GlassyPlanning;
