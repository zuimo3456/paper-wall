import type {SavedItem, WallItem} from "./wall-model";

export interface WallSource {
  snapshot(): Promise<SavedItem[]>;
  read(): Promise<SavedItem[]>;
  save(item: WallItem, revision: number): Promise<SavedItem>;
  subscribe(listener: () => void): () => void;
}
