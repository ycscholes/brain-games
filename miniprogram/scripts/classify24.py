"""Build sorted hands by the easiest exact integer solution."""
from itertools import combinations_with_replacement
from functools import lru_cache
from pathlib import Path
import json

@lru_cache(None)
def tier(cards):
    if len(cards) == 1:
        return 0 if cards[0] == 24 else 3
    best = 3
    for i, a in enumerate(cards):
        for j, b in enumerate(cards[:i]):
            rest = cards[:j] + cards[j+1:i] + cards[i+1:]
            options = [(a+b, 0), (a*b, 0), (a-b, 1)]
            if b and a % b == 0:
                options.append((a//b, 2))
            for value, cost in options:
                best = min(best, max(cost, tier(tuple(sorted(rest+(value,))))))
    return best

groups = [[], [], []]
for hand in combinations_with_replacement(range(1, 11), 4):
    rank = tier(hand)
    if rank < 3:
        groups[rank].append(','.join(map(str, hand)))
assert sum(map(len, groups)) == 556
print(list(map(len, groups)))
Path(__file__).resolve().parents[1].joinpath('src/pages/twenty-four/packs.json').write_text(json.dumps(groups)+'\n')
