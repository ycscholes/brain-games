import { useState } from "react";
import { View, Text } from "@tarojs/components";

const examples = [
  {
    question: "树在正中。哪个位置能与它配对？",
    choices: ["右上角", "正下方"],
    answer: 1,
    why: "树和帐篷必须共用一条边。",
  },
  {
    question: "第一行已经放满。树的上方在第一行，另一空位在左边，选哪里？",
    choices: ["左边", "上方"],
    answer: 0,
    why: "行已满，剩余的格子都能排除。",
  },
  {
    question: "两顶帐篷只在角上相碰，可以吗？",
    choices: ["可以", "不可以"],
    answer: 1,
    why: "帐篷四周八格都不能再放帐篷。",
  },
];
export default function Lesson() {
  const [index, setIndex] = useState(-1);
  const [choice, setChoice] = useState(-1);
  const item = examples[index];
  function open(i: number) {
    setIndex(i);
    setChoice(-1);
  }
  return (
    <View className="training-box">
      <View onClick={() => open(item ? -1 : 0)}>
        <Text className="training-heading">
          {item ? "收起教学 · " + (index + 1) + "/3" : "三步学会扎营 ›"}
        </Text>
      </View>
      {item && (
        <>
          <Text className="training-rule">{item.question}</Text>
          <View className="training-choices">
            {item.choices.map((label, i) => (
              <View
                key={label}
                className={"training-choice " + (choice === i ? "training-chosen" : "")}
                onClick={() => setChoice(i)}
              >
                <Text className="training-option">{label}</Text>
              </View>
            ))}
          </View>
          {choice >= 0 && (
            <Text className="training-rule">
              {choice === item.answer ? "正确！" : "再试一次。"}
              {item.why}
            </Text>
          )}
          {choice === item.answer && (
            <View className="training-choice" onClick={() => open(index === 2 ? -1 : index + 1)}>
              <Text className="training-option">{index === 2 ? "完成教学" : "下一步"}</Text>
            </View>
          )}
        </>
      )}
    </View>
  );
}
