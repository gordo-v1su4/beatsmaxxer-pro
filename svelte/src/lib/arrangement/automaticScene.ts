import type { ArrangementSection } from '$lib/stores/arrangement';

/** Use the same source set for future preparation and automatic scene recall. */
export function automaticSectionScene(section: ArrangementSection, replay: boolean, autoClips: boolean) {
  if (replay) return section.deckSnapshot?.scene ?? section.scene;
  return autoClips || section.clipGroupId ? section.scene : undefined;
}
