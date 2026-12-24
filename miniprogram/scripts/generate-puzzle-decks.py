"""Rebuild compact puzzle decks. Python 3, no external dependencies."""
from pathlib import Path
from random import Random
from collections import Counter
import json

rng = Random(20261224)
ROOT = Path(__file__).resolve().parents[1] / 'src/pages'
D = [(-1, 0), (0, 1), (1, 0), (0, -1)]


def neighbors(i, n):
    r, c = divmod(i, n)
    for k, (dr, dc) in enumerate(D):
        if 0 <= r + dr < n and 0 <= c + dc < n:
            yield k, i + n * dr + dc


def canonical(points, n):
    variants = []
    for _ in range(4):
        variants.extend([sorted(points), sorted((r, n-1-c) for r, c in points)])
        points = [(c, n-1-r) for r, c in points]
    return min(map(tuple, variants))


def apart(i, j, n):
    return max(abs(i//n-j//n), abs(i%n-j%n)) > 1


def camp(n):
    trees, tents = [], []
    for i in rng.sample(range(n*n), n*n):
        if i in trees or not all(apart(i, j, n) for j in tents):
            continue
        choices = [j for _, j in neighbors(i, n) if j not in trees+tents]
        if choices:
            trees.append(rng.choice(choices))
            tents.append(i)
        if len(tents) == n-1:
            break
    if len(tents) != n-1:
        return
    rows, cols = Counter(i//n for i in tents), Counter(i%n for i in tents)
    if len(rows) == len(cols) == len(tents):
        return
    options = [[j for _, j in neighbors(i, n) if j not in trees] for i in trees]
    # Enumerate all assignments. Multiple pairings of one placement count once.
    def unique(placed):
        if len(placed) == len(tents):
            return set(placed) == set(tents)
        for j in options[len(placed)]:
            r, c = divmod(j, n)
            if rows[r] and cols[c] and all(apart(j, i, n) for i in placed):
                rows[r] -= 1
                cols[c] -= 1
                if not unique(placed+[j]):
                    return False
                rows[r] += 1
                cols[c] += 1
        return True
    if unique([]):
        return canonical([divmod(i,n) for i in trees], n), [trees, tents]


def network(n):
    server = rng.randrange(n*n)
    reached = {server}
    masks = [0]*(n*n)
    while len(reached) < n*n:
        i, k, j = rng.choice([(i,k,j) for i in sorted(reached)
                             for k,j in neighbors(i,n) if j not in reached])
        masks[i] |= 1 << k
        masks[j] |= 1 << ((k+2)%4)
        reached.add(j)
    if sum(m in (1,2,4,8) for m in masks) < n+1:
        return
    # Only accept boards whose reciprocal port constraints force every orientation.
    domains = []
    for i, mask in enumerate(masks):
        valid = sum(1 << k for k,_ in neighbors(i,n))
        rotations = {(mask << k | mask >> (4-k)) & 15 for k in range(4)}
        domains.append({mask} if i == server else {m for m in rotations if not m & ~valid})
    changed = True
    while changed:
        changed = False
        for i, domain in enumerate(domains):
            for k,j in neighbors(i,n):
                allowed = {m >> ((k+2)%4) & 1 for m in domains[j]}
                keep = {m for m in domain if m >> k & 1 in allowed}
                if keep != domain:
                    domain.intersection_update(keep)
                    changed = True
    if all(domain == {masks[i]} for i,domain in enumerate(domains)):
        points = [(2*(i//n)+dr,2*(i%n)+dc) for i,m in enumerate(masks)
                  for k,(dr,dc) in enumerate(D) if k in (1,2) and m >> k & 1]
        return canonical(points, 2*n-1), [server, ''.join(format(m,'x') for m in masks)]


def boundary(cells, n):
    graph = {}
    edges = set()
    for i in cells:
        a = i+i//n
        square = [a,a+1,a+n+2,a+n+1,a]
        for x,y in zip(square,square[1:]):
            edges.symmetric_difference_update([tuple(sorted((x,y)))])
    for x,y in sorted(edges):
        graph.setdefault(x,[]).append(y)
        graph.setdefault(y,[]).append(x)
    if any(len(v)!=2 for v in graph.values()):
        return
    path = [min(graph)]
    while True:
        x,y = graph[path[-1]]
        path.append(y if len(path)>1 and x==path[-2] else x)
        if path[-1] == path[0]:
            return path if len(path)==len(edges)+1 else None


def loop(n):
    cells = {rng.randrange(n*n)}
    for _ in range(rng.randint(n*n//2, n*n*3//4)):
        choices = list({j for i in cells for _,j in neighbors(i,n)} - cells)
        rng.shuffle(choices)
        for j in choices:
            if boundary(cells|{j}, n):
                cells.add(j)
                break
    path = boundary(cells,n)
    if len(path) < n*4+1:
        return
    answer = {tuple(sorted(e)) for e in zip(path,path[1:])}
    hidden = rng.sample(range(n*n), 6 if n==5 else 10)
    constraints = []
    for i in range(n*n):
        if i in hidden:
            continue
        a = i+i//n
        edges = {(a,a+1),(a,a+n+1),(a+1,a+n+2),(a+n+1,a+n+2)}
        constraints.append((edges, [len(edges & answer)]))
    for i in range((n+1)**2):
        edges = {tuple(sorted((i,j))) for _,j in neighbors(i,n+1)}
        constraints.append((edges, [0,2]))
    # Prove uniqueness with clue sums and degree 0/2 alone, rejecting ambiguous
    # partial boards even when a single-loop search might resolve them.
    def forced(on, off, depth):
        while True:
            prev = len(on)+len(off)
            branch = None
            for edges, counts in constraints:
                left = edges-on-off
                used = len(edges & on)
                need = [v-used for v in counts if used <= v <= used+len(left)]
                if not need:
                    return True
                if not left:
                    continue
                if max(need)==0:
                    off.update(left)
                elif min(need)==len(left):
                    on.update(left)
                elif branch is None or len(left)<len(branch):
                    branch = left
            if prev==len(on)+len(off):
                break
        if not branch:
            return on==answer
        if not depth:
            return False
        edge = {min(branch)}
        return forced(on|edge,off.copy(),depth-1) and forced(on.copy(),off|edge,depth-1)
    if forced(set(),set(), 4 if n==5 else 7):
        return canonical([divmod(i,n) for i in cells],n), [path,hidden]


for game, generate, size in [('tents-camp',camp,6),('netwalk',network,4),('loop-line',loop,5)]:
    decks = {}
    for difficulty,n in [('normal',size),('hard',size+1)]:
        deck = {}
        while len(deck) < 96:
            result = generate(n)
            if result:
                key, data = result
                deck[key] = data
        decks[difficulty] = list(deck.values())
        print(game, difficulty, len(deck), flush=True)
    (ROOT/game/'deck.json').write_text(json.dumps(decks,separators=(',',':'))+'\n')
