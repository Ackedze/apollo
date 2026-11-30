'use strict';
const SCHEMA = 'apollo.reglyph.v1';
const OPERATIONS = new Set(['ready','reset','scan','review','selection-decision','scenario','go-to','preview','icon-preview','flush-previews','clear-preview-cache','replace','undo']);
function contextValid(value) {
  return value && Object.keys(value).length === 2 && ['b2b','b2c','site','invest'].includes(value.channelId) && ['Desktop','MobileWeb','iOS','Android'].includes(value.pickerLabel);
}
const desktop = context => context?.channelId === 'b2b' && context.pickerLabel === 'Desktop';
const supported = context => contextValid(context) && (desktop(context) || ['iOS','Android'].includes(context.pickerLabel));
const contextKey = context => context.channelId + ':' + context.pickerLabel;
module.exports = {SCHEMA, OPERATIONS, contextValid, desktop, supported, contextKey};
