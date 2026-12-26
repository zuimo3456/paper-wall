import type {SavedItem, WallItem, Paper} from "./wall-model";

export interface WallSource {
  snapshot(): Promise<SavedItem[]>;
  read(): Promise<SavedItem[]>;
  save(item: WallItem, revision: number, original?: SavedItem): Promise<SavedItem>;
  convertTodo?(before:SavedItem,paper:Paper):Promise<SavedItem[]>;
  saveBatch?(changes:{before:SavedItem;after:WallItem}[]): Promise<SavedItem[]>;
  subscribe(listener: () => void): () => void;
}
