import { Input, Text, View, Image } from "@tarojs/components";
import Taro, { useDidShow } from "@tarojs/taro";
import { useEffect, useState } from "react";
import { GAME_TITLE_MAP, getGameById, getTrainingEntryId } from "../../config/gameCatalog";
import { day, due, review } from "../../domain/training/plan";
import { ReviewShapes } from "../../components/TrainingSurface";
import { isReviewableCard, matches, practiceMode, type Card, type Book } from "../../domain/training/notebook";
import { readBook, saveBook, reportBookError } from "../../utils/notebook";

export default function Notebook({ initial }: { initial: string }) {
  const [book, setBook] = useState<Book>({ cards: [], runs: [] });
  const [game, setGame] = useState(initial === "number-order" ? "digit-span" : initial);
  const [tab, setTab] = useState("due");
  const done = tab === "done";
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
  // Keep the complete book for writes, including cards from unavailable games.
  const visibleCards = book.cards.filter(isReviewableCard);
  const group = visibleCards.filter((c) => game === "all" || game === getTrainingEntryId(c.gameId));
  const today = day(new Date());
  const pending = group.filter((c) => due(c, today)).sort((a, b) => b.count - a.count);
  const future = group
    .filter((c) => !c.mastered && !due(c, today))
    .sort((a, b) => a.due!.localeCompare(b.due!));
  const mastered = group.filter((c) => c.mastered);
  const list = done ? mastered : tab === "later" ? future : pending;
  function open(card: Card | null) {
    setActive(card);
    setAnswer("");
    setChecked(false);
    setHidden(false);
  }
  function update(card: Card, action: "pass" | "reset" | "remove" | "miss" = "pass") {
    const cards = book.cards.filter((c) => c !== card);
    const revised = review(card, action === "pass");
    if (action !== "remove") cards.unshift(revised);
    const next = { ...book, cards };
    try {
      saveBook(next);
      setBook(next);
      if (action === "miss") {
        setActive(revised);
        return;
      }
      if (action === "pass")
        void Taro.showToast({
          title: revised.mastered ? "已掌握" : `下次复习 ${revised.due}`,
          icon: "none",
        });
      if (action === "reset") setTab("due");
      open(null);
    } catch {
      reportBookError();
    }
  }
  if (active) {
    const check = () => {
      if (!answer.trim() || checked) return;
      if (!matches(active, answer)) update(active, "miss");
      setChecked(true);
    };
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
                  onConfirm={check}
                />
              )}
              <View className="training-primary" onClick={check}>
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
            <Text className="training-note">{active.note}</Text>
            {checked && !correct && (
              <View className="training-primary" onClick={() => open(active)}>
                重新作答
              </View>
            )}
            {(correct || mode === "review") && due(active, today) && (
              <View className="training-primary" onClick={() => update(active)}>
                {review(active, true).mastered
                  ? "标记已掌握"
                  : `完成复习 · 下次 ${review(active, true).due}`}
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
      <Text className="training-note">
        复习间隔为 1、3、7、14 天。答错从今天重新开始，提前练习不提前升级。
      </Text>
      <View className="book-filters">
        {["all", ...new Set(visibleCards.map((c) => getTrainingEntryId(c.gameId)))].map((id) => (
          <View
            key={id}
            className={game === id ? "book-selected" : "book-chip"}
            onClick={() => {
              setGame(id);
              setLimit(10);
            }}
          >
            {id === "all" ? "全部" : id === "digit-span" ? "顺序记忆" : GAME_TITLE_MAP[id as Card["gameId"]]}
          </View>
        ))}
      </View>
      <View className="training-line">
        {[
          ["due", "今日", pending.length],
          ["later", "待复习", future.length],
          ["done", "已掌握", mastered.length],
        ].map(([id, label, n]) => (
          <View
            key={id}
            className={tab === id ? "book-selected" : "book-chip"}
            onClick={() => {
              setTab(String(id));
              setLimit(10);
            }}
          >
            {label} {n}
          </View>
        ))}
      </View>
      {loaded && !list.length && (
        <Text className="training-note">
          {done
            ? "掌握后会收录到这里"
            : tab === "later"
              ? "暂无后续安排"
              : future.length
                ? `今日已完成 · 下次复习 ${future[0].due}`
                : "今天没有待复习的题目"}
        </Text>
      )}
      {list.slice(0, limit).map((c, i) => (
        <View key={i} className="training-box book-card">
          <Text className="training-note">
            {GAME_TITLE_MAP[c.gameId]} · 错 {c.count} 次 {tab === "later" ? ` · ${c.due}` : ""}
          </Text>
          <Text className="training-heading">{c.prompt}</Text>
          <View className="training-line">
            <Text className="training-link" onClick={() => open(c)}>
              {practiceMode(c.gameId, c.choices) === "review" ? "查看复盘" : "重新作答"} ›
            </Text>
            {done && (
              <Text className="training-link" onClick={() => update(c, "reset")}>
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
                    if (r.confirm) update(c, "remove");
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
