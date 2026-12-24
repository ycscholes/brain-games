import { useState } from "react";
import { View, Text } from "@tarojs/components";
import Taro, { useDidShow } from "@tarojs/taro";
import { COACH, readDrills, skillOf, updateDrills, weakest } from "./coach";
import { generateMathOptions } from "./mathStages";

function load() {
  return readDrills(Taro.getStorageSync(COACH));
}
export default function CoachPanel() {
  const [list, setList] = useState(load);
  const [options, setOptions] = useState<number[]>([]);
  const [answer, setAnswer] = useState<number>();
  const [offset, setOffset] = useState(0);
  useDidShow(() => {
    setList(load());
    setOptions([]);
    setAnswer(undefined);
    setOffset(0);
  });
  const weak = weakest(list);
  const ordered = [...list].sort(
    (a, b) => Number(skillOf(b.problem) === weak) - Number(skillOf(a.problem) === weak),
  );
  const item = ordered[offset % ordered.length];
  if (!item) return null;
  const p = item.problem;
  const close = () => {
    setList(load());
    setOptions([]);
    setAnswer(undefined);
    setOffset(0);
  };
  return (
    <View className="training-box">
      <Text className="training-heading">建议练习 · {weak}</Text>
      {!options.length ? (
        <View className="training-choice" onClick={() => setOptions(generateMathOptions(p.answer))}>
          <Text className="training-option">错题与慢题 · {list.length} 道</Text>
          <Text className="training-caption">优先练薄弱项，答对移出，不计分</Text>
        </View>
      ) : (
        <>
          <Text className="training-rule">
            {item.slow ? "用时较长" : "曾答错 " + item.errors + " 次"} · {p.question}
          </Text>
          <View className="training-choices">
            {options.map((value) => (
              <View
                key={value}
                className={
                  "training-choice " +
                  (answer !== undefined && value === p.answer ? "training-chosen" : "")
                }
                onClick={() => {
                  if (answer !== undefined) return;
                  setAnswer(value);
                  Taro.setStorageSync(COACH, updateDrills(list, p, value === p.answer, 0));
                }}
              >
                <Text className="training-option">{value}</Text>
              </View>
            ))}
          </View>
          {answer !== undefined && (
            <View
              className="training-choice"
              onClick={() => {
                const remaining = load();
                if (!remaining.length) {
                  close();
                  return;
                }
                const focus = weakest(remaining);
                const sorted = [...remaining].sort(
                  (a, b) =>
                    Number(skillOf(b.problem) === focus) - Number(skillOf(a.problem) === focus),
                );
                const i = sorted.length > 1 && sorted[0].problem.question === p.question ? 1 : 0;
                setList(remaining);
                setOffset(i);
                setAnswer(undefined);
                setOptions(generateMathOptions(sorted[i].problem.answer));
              }}
            >
              <Text className="training-option">
                {answer === p.answer ? "答对了" : "正确答案 " + p.answer} ·{" "}
                {answer === p.answer && list.length === 1 ? "完成" : "下一题"}
              </Text>
            </View>
          )}
          <View className="training-choice" onClick={close}>
            <Text className="training-caption">收起练习</Text>
          </View>
        </>
      )}
    </View>
  );
}
