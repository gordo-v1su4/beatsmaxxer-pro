import {derived} from 'svelte/store';
import {clipLibrary} from '$lib/stores/clipLibrary';
import {videoLayers} from '$lib/stores/rack';
import {RACK_SLOT_IDS} from '$lib/modules/rackSlots';

// Both picture lanes and Arrange pads reuse the library's existing stills.
// No new video elements, frame readbacks or per-tick thumbnail work.
export const shotPosters=derived([videoLayers,clipLibrary],([layers,library])=>
  RACK_SLOT_IDS.map(slot=>{
    const layer=layers[slot];
    if(!layer)return null;
    return library.find(({source})=>source.kind==='file'?
      source.file===layer.file:source.url===layer.url)?.thumbnail;
  })
);
