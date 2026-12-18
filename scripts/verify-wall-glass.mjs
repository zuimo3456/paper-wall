import assert from 'node:assert/strict';
import {frostMask} from '../lib/wall-glass.ts';

const header = {left:20,right:980,top:16,bottom:80};
const dock = {left:270,right:730,top:670,bottom:720};
const page = (left,top) => ({left,top,right:left+300,bottom:top+460});
assert.equal(frostMask(header, [page(60,80)]), '');
assert.equal(frostMask(dock, [page(-30,320),page(740,330)]), '');
const high = page(65,-120), low = page(310,300);
assert.match(frostMask(header, [high]), /0\.11/);
assert.equal(frostMask(dock, [high]), '');
assert.match(frostMask(dock, [low]), /0\.11/);
assert.equal(frostMask(header, [low]), '');
assert.match(frostMask(header,[page(200,68)]), /0\.55/);
const two = frostMask(header,[high, page(590,10)]);
assert.equal(two.match(/linear-gradient/g).length,2);
assert.equal(frostMask(header, []),'');
console.log('PASS header and dock independently reveal partially or fully occluded papers and clear on exit');
