import { Input, Text, View, Image } from "@tarojs/components";
import Taro, { useDidShow } from "@tarojs/taro";
import { useEffect, useState } from "react";
import { GAME_TITLE_MAP, getGameById } from "../../config/gameCatalog";
import { ReviewShapes } from "../../components/TrainingSurface";
import { matches, practiceMode, type Card, type Book } from "../../domain/training/notebook";
import { readBook, saveBook, reportBookError } from "../../utils/notebook";

export default function Notebook({ initial }: { initial: string }) {
  const [book, setBook] = useState<Book>({ cards: [], runs: [] });
  const [game, setGame] = useState(initial);
  const [done, setDone] = useState(false);
  const [active, setActive] = useState<Card | null>(null);
  const [answer, setAnswer] = useState("");
  const [hidden, setHidden] = useState(false);
  const [checked, setChecked] = useState(false);
  const [limit, setLimit] = useState(10);
  const refresh = () => {
    try {
      setBook(readBook());
    } catch {
      reportBookError();
    }
  };
  useDidShow(() => {
    refresh();
    setActive(null);
  });
  const [loaded, setLoaded] = useState(false);
  // The notebook can also open inside the already visible records page.
  useEffect(() => {
    refresh();
    setLoaded(true);
  }, []);
  const group = book.cards.filter((c) => game === "all" || game === c.gameId);
  const pending = group.filter((c) => !c.mastered).sort((a, b) => b.count - a.count);
  const list = done ? group.filter((c) => c.mastered) : pending;
  function open(card: Card | null) {
    setActive(card);
    setAnswer("");
    setChecked(false);
    setHidden(false);
  }
  function update(card: Card, remove = false) {
    const cards = book.cards.filter((c) => c !== card);
    if (!remove) cards.unshift({ ...card, mastered: !card.mastered });
    const next = { ...book, cards };
    try {
      saveBook(next);
      setBook(next);
      open(null);
    } catch {
      reportBookError();
    }
  }
  if (active) {
    const mode = practiceMode(active.gameId, active.choices);
    const recall = mode === "recall" && !hidden;
    const correct = checked && matches(active, answer);
    const url = getGameById(active.gameId)?.url;
    return (
      <View className="training-box book-card">
        <View className="training-line">
          <Text className="training-heading">{GAME_TITLE_MAP[active.gameId]}</Text>
          <Text className="training-link" onClick={() => open(null)}>
            返回列表
          </Text>
        </View>
        <Text className="training-heading">{active.prompt}</Text>
        {active.gameId === "color-trap" && <Text className="training-note">{active.note}</Text>}
        {active.letters && (
          <Text className="training-note">备选字　{active.letters.join("　")}</Text>
        )}
        <ReviewShapes entry={active} />
        {mode === "review" ? (
          <View className="training-note">原场景需要在游戏中重现。先复盘，再练同类题。</View>
        ) : recall ? (
          <>
            <Text className="training-heading">{active.expected}</Text>
            <View className="training-primary" onClick={() => setHidden(true)}>
              记好了，隐藏数字
            </View>
          </>
        ) : (
          !checked && (
            <>
              {active.choices?.length ? (
                <View className="book-filters">
                  {active.choices.map((choice, i) => (
                    <View
                      key={i}
                      className={answer === choice ? "book-selected" : "book-chip"}
                      onClick={() => setAnswer(choice)}
                    >
                      {choice}
                    </View>
                  ))}
                </View>
              ) : (
                <Input
                  className="book-answer"
                  value={answer}
                  placeholder={
                    active.gameId === "number-order" ? "按顺序输入，用空格分隔" : "输入答案"
                  }
                  onInput={(e) => setAnswer(e.detail.value)}
                  onConfirm={() => answer.trim() && setChecked(true)}
                />
              )}
              <View className="training-primary" onClick={() => answer.trim() && setChecked(true)}>
                核对答案
              </View>
            </>
          )
        )}
        {(checked || mode === "review") && (
          <>
            {checked && (
              <Text className={correct ? "training-right" : "training-wrong"}>
                {correct ? "答对了" : "再想想"} · {answer}
              </Text>
            )}
            <Text className="training-note">原回答　{active.given}</Text>
            {active.givenImage && (
              <Image className="training-review-image" src={active.givenImage} />
            )}
            <Text className="training-right">正确答案　{active.expected}</Text>
            {active.expectedImage && (
              <Image className="training-review-image" src={active.expectedImage} />
            )}
            {active.gameId !== "color-trap" && <Text className="training-note">{active.note}</Text>}
            {checked && !correct && (
              <View className="training-primary" onClick={() => open(active)}>
                重新作答
              </View>
            )}
            {(correct || mode === "review") && !active.mastered && (
              <View className="training-primary" onClick={() => update(active)}>
                标记已掌握
              </View>
            )}
          </>
        )}
        {url && (
          <View className="training-link" onClick={() => void Taro.navigateTo({ url })}>
            进入同类训练 ›
          </View>
        )}
      </View>
    );
  }
  return (
    <View className="book-card">
      <Text className="training-note">本机保存 150 道 · 易错优先 · 重练不计分</Text>
      <View className="book-filters">
        {["all", ...new Set(book.cards.map((c) => c.gameId))].map((id) => (
          <View
            key={id}
            className={game === id ? "book-selected" : "book-chip"}
            onClick={() => {
              setGame(id);
              setLimit(10);
            }}
          >
            {id === "all" ? "全部" : GAME_TITLE_MAP[id as Card["gameId"]]}
          </View>
        ))}
      </View>
      <View className="training-line">
        <View className={!done ? "book-selected" : "book-chip"} onClick={() => setDone(false)}>
          待重练 {pending.length}
        </View>
        <View className={done ? "book-selected" : "book-chip"} onClick={() => setDone(true)}>
          已掌握 {group.length - pending.length}
        </View>
      </View>
      {loaded && !list.length && (
        <Text className="training-note">{done ? "掌握后会收录到这里" : "暂无待重练的题目"}</Text>
      )}
      {list.slice(0, limit).map((c, i) => (
        <View key={i} className="training-box book-card">
          <Text className="training-note">
            {GAME_TITLE_MAP[c.gameId]} · 错 {c.count} 次
          </Text>
          <Text className="training-heading">{c.prompt}</Text>
          <View className="training-line">
            <Text className="training-link" onClick={() => open(c)}>
              {practiceMode(c.gameId, c.choices) === "review" ? "查看复盘" : "重新作答"} ›
            </Text>
            {done && (
              <Text className="training-link" onClick={() => update(c)}>
                移回待练
              </Text>
            )}
            <Text
              className="training-note"
              onClick={() =>
                void Taro.showModal({
                  title: "删除这道错题？",
                  content: c.prompt,
                  success: (r) => {
                    if (r.confirm) update(c, true);
                  },
                })
              }
            >
              删除
            </Text>
          </View>
        </View>
      ))}
      {limit < list.length && (
        <View className="training-link" onClick={() => setLimit(limit + 10)}>
          加载更多
        </View>
      )}
    </View>
  );
}
