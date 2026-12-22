import Taro from "@tarojs/taro";
import type { Book } from "../domain/training/notebook";

export const NOTEBOOK_KEY = "training_mistakes_v1";
export function readBook(): Book {
  const raw = Taro.getStorageSync(NOTEBOOK_KEY);
  if (!raw) return { cards: [], runs: [] };
  const book = JSON.parse(raw);
  if (!Array.isArray(book.cards) || !Array.isArray(book.runs)) throw new Error("Invalid notebook");
  return book;
}
export function saveBook(book: Book) {
  Taro.setStorageSync(NOTEBOOK_KEY, JSON.stringify(book));
}
export function reportBookError() {
  void Taro.showToast({ title: "错题本读写失败，请检查本机存储", icon: "none" });
}

export function readPlanCards() {
  try {
    return readBook().cards;
  } catch {
    reportBookError();
    return [];
  }
}
