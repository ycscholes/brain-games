import {
  BIRD_COUNT_TOTAL_QUESTIONS,
  createBirdCountOptions,
  createBirdCountQuestion,
  createBirdCountSession,
  getBirdCountRevealMs,
  getBirdCountTarget,
  getPetCountTotal,
  PET_COUNT_MOODS,
  PET_COUNT_SKINS,
  scoreBirdCountQuestion,
} from "../../src/pages/bird-count/gameLogic";

describe("bird-count game logic", () => {
  test("creates 8-question normal and hard sessions", () => {
    expect(createBirdCountSession("normal")).toHaveLength(BIRD_COUNT_TOTAL_QUESTIONS);
    expect(createBirdCountSession("hard")).toHaveLength(BIRD_COUNT_TOTAL_QUESTIONS);
  });

  test("pet count skin pool includes gecko and turtle", () => {
    expect(PET_COUNT_SKINS).toEqual(["cat", "dog", "rabbit", "bear", "panda", "gecko", "turtle"]);
  });

  test("uses a provided pet skin pool for target and decoy pets", () => {
    const question = createBirdCountQuestion("normal", 0, ["dog", "rabbit"]);
    const usedSkins = new Set(question.pets.map((pet) => pet.skin));

    expect(["dog", "rabbit"]).toContain(question.targetSkin);
    usedSkins.forEach((skin) => {
      expect(["dog", "rabbit"]).toContain(skin);
    });
  });

  test("distinguishes adopted pets that share the same skin", () => {
    const question = createBirdCountQuestion("normal", 0, [
      { id: "pet-custom-cat-1", skin: "cat" },
      { id: "pet-custom-cat-2", skin: "cat" },
    ]);

    expect(question.targetPetKey).toBe("pet-custom-cat-1");
    expect(question.targetSkin).toBe("cat");
    expect(question.pets.filter((pet) => pet.petKey === question.targetPetKey)).toHaveLength(question.answer);
    expect(question.pets.filter((pet) => pet.skin === question.targetSkin).length).toBeGreaterThan(question.answer);
    question.pets
      .filter((pet) => pet.petKey !== question.targetPetKey)
      .forEach((pet) => {
        expect(pet.targetOrder).toBeUndefined();
      });
  });

  test("falls back to the full pet pool when a provided pool is empty", () => {
    const question = createBirdCountQuestion("normal", 0, []);

    expect(PET_COUNT_SKINS).toContain(question.targetSkin);
    expect(question.pets).toHaveLength(question.totalPets);
  });

  test("normal questions use target pets, decoys, and slower reveal timing", () => {
    createBirdCountSession("normal").forEach((question, index) => {
      expect(Math.abs(question.answer - getBirdCountTarget("normal", index))).toBeLessThanOrEqual(1);
      expect(question.totalPets).toBe(getPetCountTotal("normal", index));
      expect(question.pets).toHaveLength(question.totalPets);
      expect(question.pets.filter((pet) => pet.skin === question.targetSkin)).toHaveLength(question.answer);
      expect(PET_COUNT_SKINS).toContain(question.targetSkin);
      expect(question.answer).toBeGreaterThanOrEqual(3);
      expect(question.answer).toBeLessThanOrEqual(7);
      expect(question.revealMs).toBe(getBirdCountRevealMs("normal", index));
      expect(question.revealMs).toBeGreaterThanOrEqual(2350);
    });
  });

  test("hard questions use more mixed pets and faster reveal timing", () => {
    createBirdCountSession("hard").forEach((question, index) => {
      expect(Math.abs(question.answer - getBirdCountTarget("hard", index))).toBeLessThanOrEqual(1);
      expect(question.totalPets).toBe(getPetCountTotal("hard", index));
      expect(question.pets).toHaveLength(question.totalPets);
      expect(question.pets.filter((pet) => pet.skin === question.targetSkin)).toHaveLength(question.answer);
      expect(question.answer).toBeGreaterThanOrEqual(5);
      expect(question.answer).toBeLessThanOrEqual(9);
      expect(question.laneCount).toBe(4);
      expect(question.revealMs).toBe(getBirdCountRevealMs("hard", index));
      expect(question.revealMs).toBeLessThanOrEqual(2800);
    });
  });

  test("hard rounds keep three-row spacing and leave time after scrolling", () => {
    for (const q of createBirdCountSession("hard")) {
      expect(q.scrollMs).toBeGreaterThanOrEqual(q.totalPets * 100);
      expect(q.revealMs - q.scrollMs).toBeGreaterThanOrEqual(200);
      // Three rows share a strip 240% as wide as the viewport.
      q.pets.slice(3).forEach((pet, i) => {
        expect((pet.x - q.pets[i].x) * 2.4).toBeGreaterThan(28);
      });
    }
  });

  test("generated pets have unique ids and bounded scroll positions", () => {
    const question = createBirdCountQuestion("hard", 7);
    const ids = new Set(question.pets.map((pet) => pet.id));

    expect(ids.size).toBe(question.pets.length);
    question.pets.forEach((pet) => {
      expect(PET_COUNT_SKINS).toContain(pet.skin);
      expect(pet.x).toBeGreaterThanOrEqual(0);
      expect(pet.x).toBeLessThanOrEqual(100);
      expect(pet.y).toBeGreaterThanOrEqual(58);
      expect(pet.y).toBeLessThanOrEqual(86);
      expect(pet.lane).toBeGreaterThanOrEqual(0);
      expect(pet.lane).toBeLessThan(question.laneCount);
    });
  });

  test("generated pets are distributed through the full farm strip", () => {
    const question = createBirdCountQuestion("hard", 7);
    const xs = question.pets.map((pet) => pet.x);
    const firstHalfCount = xs.filter((x) => x < 50).length;
    const secondHalfCount = xs.filter((x) => x >= 50).length;

    expect(Math.min(...xs)).toBeLessThanOrEqual(10);
    expect(Math.max(...xs)).toBeGreaterThanOrEqual(90);
    expect(firstHalfCount).toBeGreaterThan(0);
    expect(secondHalfCount).toBeGreaterThan(0);
    expect(Math.abs(firstHalfCount - secondHalfCount)).toBeLessThanOrEqual(1);
  });

  test("generated pets use valid stable moods without changing target counts", () => {
    createBirdCountSession("hard").forEach((question) => {
      question.pets.forEach((pet) => {
        expect(PET_COUNT_MOODS).toContain(pet.mood);
      });

      expect(question.pets.filter((pet) => pet.skin === question.targetSkin)).toHaveLength(question.answer);
    });
  });

  test("generated pets use bounded scale without changing target counts", () => {
    createBirdCountSession("hard").forEach((question) => {
      question.pets.forEach((pet) => {
        expect(pet.scale).toBeGreaterThanOrEqual(1);
        expect(pet.scale).toBeLessThanOrEqual(1.5);
      });

      expect(question.pets.filter((pet) => pet.skin === question.targetSkin)).toHaveLength(question.answer);
    });
  });

  test("target pets have continuous order labels by appearance", () => {
    createBirdCountSession("normal").forEach((question) => {
      const targets = question.pets
        .filter((pet) => pet.skin === question.targetSkin)
        .sort((left, right) => left.x - right.x);
      const decoys = question.pets.filter((pet) => pet.skin !== question.targetSkin);

      expect(targets.map((pet) => pet.targetOrder)).toEqual(
        Array.from({ length: question.answer }, (_, index) => index + 1),
      );
      decoys.forEach((pet) => {
        expect(pet.targetOrder).toBeUndefined();
      });
    });
  });

  test("options include the correct answer once", () => {
    for (let answer = 4; answer <= 12; answer += 1) {
      const options = createBirdCountOptions(answer);

      expect(options).toHaveLength(4);
      expect(new Set(options).size).toBe(4);
      expect(options.filter((option) => option === answer)).toHaveLength(1);
    }
  });

  test("scores correct answers with speed and combo bonuses", () => {
    expect(scoreBirdCountQuestion({
      selectedAnswer: 8,
      correctAnswer: 8,
      answerMs: 1000,
      currentCombo: 2,
    })).toEqual({
      correct: true,
      speedBonus: 1,
      comboBonus: 1,
      score: 6,
    });

    expect(scoreBirdCountQuestion({
      selectedAnswer: 7,
      correctAnswer: 8,
      answerMs: 1000,
      currentCombo: 4,
    })).toEqual({
      correct: false,
      speedBonus: 0,
      comboBonus: 0,
      score: 0,
    });
  });

  test("keeps the speed-mode session and wrong-answer scoring invariant", () => {
    (["normal", "hard"] as const).forEach((difficulty) => {
      expect(createBirdCountSession(difficulty)).toHaveLength(BIRD_COUNT_TOTAL_QUESTIONS);
    });
    expect(scoreBirdCountQuestion({
      selectedAnswer: 2,
      correctAnswer: 3,
      answerMs: 1,
      currentCombo: 99,
    })).toMatchObject({ correct: false, score: 0 });
  });
});

test("the same speed question can have different valid answers", () => {
  for (const difficulty of ["normal", "hard"] as const) {
    const answers = Array.from({ length: 40 }, () => createBirdCountQuestion(difficulty, 3).answer);
    expect(new Set(answers).size).toBeGreaterThan(1);
  }
});
