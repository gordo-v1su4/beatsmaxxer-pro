import {writable} from 'svelte/store';
import type {MusicBank} from '$lib/modules/musicDrive';

export let liveMusic:MusicBank=new Map();
export let musicRevision=0;
export const outputMusic=writable<MusicBank>(liveMusic);
outputMusic.subscribe(bank=>{liveMusic=bank;musicRevision++;});
