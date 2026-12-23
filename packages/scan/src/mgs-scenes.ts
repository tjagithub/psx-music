import eu from "../../../data/konami/kcej/metal-gear-solid/eu/scenes.json";
import jp from "../../../data/konami/kcej/metal-gear-solid/jp/scenes.json";
import integral from "../../../data/konami/kcej/metal-gear-solid/jp-integral/scenes.json";

type Range = [number, number];
/** A scene set: exact clips, and spans that hold whole runs of them (sectors in VOX.DAT). */
export interface Scene {
  set: string;
  clips?: Range[];
  spans?: Range[];
}
interface SceneFile {
  serial: string;
  scenes: Scene[];
}

const FILES: SceneFile[] = [eu, jp, integral] as unknown as SceneFile[];

/** The hand-made scenes of the disc with this boot serial (none for an unknown disc). */
export const scenesFor = (serial?: string): Scene[] =>
  FILES.find((f) => f.serial === serial)?.scenes ?? [];

/** The scene set of a clip at these sectors from the start of its file. */
export const sceneOf = (scenes: Scene[], at: number, end: number): string | undefined =>
  scenes.find(
    (s) =>
      s.clips?.some(([a, b]) => a === at && b === end)
      || s.spans?.some(([a, b]) => a <= at && end <= b),
  )?.set;
