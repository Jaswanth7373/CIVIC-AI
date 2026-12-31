"""Training of the layers on top of the pretrained search models (used by ``scripts/train_rag_models.py``).

All three search layers learn the same goal: *of all labelled complaints, the ones found first should have the same
category as the question*. For a question q with category c the loss is ``-log(sum of softmax scores of documents of
category c)`` (neighbourhood component analysis). The question itself is left out of its own documents.

Naturally worded complaints count ``NATURAL_WEIGHT`` times a template sentence, because there are fewer of them and
they look like what citizens write. Everything is seeded; a full training takes a few minutes on a CPU.
"""
import numpy as np

from .encoders import COLBERT_QUERY_LENGTH

NATURAL_WEIGHT = 4.0
SEED = 0
BGE_TARGET_DIM = 256


def _torch():
    import torch

    torch.manual_seed(SEED)
    return torch


def neighbour_loss(torch, similarity, query_labels, document_labels):
    log_p = torch.log_softmax(similarity, dim=1)
    other = query_labels[:, None] != document_labels[None]
    return -torch.logsumexp(log_p.masked_fill(other, -1e9), dim=1).mean()


def train_bge_projection(views, labels, weights, *, steps=240, batch=256, temperature=0.05):
    """2048 -> 256 projection of the BGE-M3 vectors, started from their principal components."""
    torch = _torch()
    x, y = torch.tensor(views), torch.tensor(labels)
    _, _, start = torch.pca_lowrank(x, q=BGE_TARGET_DIM, center=False, niter=4)
    projection = torch.nn.Parameter(start.clone())
    optimizer = torch.optim.AdamW([projection], lr=2e-3, weight_decay=1e-3)
    chance = torch.tensor(weights / weights.sum())
    for _ in range(steps):
        pick = torch.multinomial(chance, min(batch, len(x)))
        z = torch.nn.functional.normalize(x @ projection, dim=1)
        itself = torch.zeros(len(pick), len(x), dtype=torch.bool)
        itself[torch.arange(len(pick)), pick] = True
        loss = neighbour_loss(torch, (z[pick] @ z.T / temperature).masked_fill(itself, -1e9), y[pick], y)
        optimizer.zero_grad()
        loss.backward()
        optimizer.step()
    return projection.detach().numpy()


def train_splade_gain(weights_matrix, labels, weights, *, steps=100, batch=192, temperature=5.0, decay=2e-4):
    """One importance factor per vocabulary word (starts at 1; ``decay`` keeps unseen words near 1)."""
    torch = _torch()
    vocabulary = np.flatnonzero(np.asarray((weights_matrix > 0).sum(axis=0)).ravel())
    x, y = torch.tensor(weights_matrix[:, vocabulary].toarray()), torch.tensor(labels)
    log_gain = torch.nn.Parameter(torch.zeros(len(vocabulary)))
    optimizer = torch.optim.Adam([log_gain], lr=0.03)
    chance = torch.tensor(weights / weights.sum())
    for _ in range(steps):
        pick = torch.multinomial(chance, min(batch, len(x)))
        z = x * torch.exp(log_gain / 2)   # the factor is shared equally by question and document
        itself = torch.zeros(len(pick), len(x), dtype=torch.bool)
        itself[torch.arange(len(pick)), pick] = True
        loss = neighbour_loss(torch, (z[pick] @ z.T / temperature).masked_fill(itself, -1e9), y[pick], y)
        loss = loss + decay * (log_gain ** 2).sum()
        optimizer.zero_grad()
        loss.backward()
        optimizer.step()
    gain = np.ones(weights_matrix.shape[1], dtype=np.float32)
    gain[vocabulary] = np.exp(log_gain.detach().numpy() / 2)
    return gain


def pad_words(rows):
    """``(array (n, longest, dim), mask)`` of word-vector lists of different length."""
    longest = max(len(r) for r in rows)
    padded = np.zeros((len(rows), longest, rows[0].shape[1]), dtype=np.float32)
    for i, row in enumerate(rows):
        padded[i, : len(row)] = row
    return padded, np.arange(longest)[None] < np.array([len(r) for r in rows])[:, None]


def train_colbert_projection(start, questions, documents, labels, weights, *, steps=120, temperature=0.05):
    """Continue training ColBERTv2's own word projection (768 -> 128) from the published weights."""
    torch = _torch()
    normalize = torch.nn.functional.normalize
    projection = torch.nn.Parameter(torch.tensor(np.array(start, dtype=np.float32)))
    optimizer = torch.optim.Adam([projection], lr=3e-4)
    random, chance, y = np.random.default_rng(SEED), weights / weights.sum(), torch.tensor(labels)
    everything = np.arange(len(labels))
    for _ in range(steps):
        asked = random.choice(everything, min(24, len(labels) // 3), p=chance, replace=False)
        rest = np.setdiff1d(everything, asked)
        shown = random.choice(rest, min(96, len(rest)), replace=False)
        words, mask = pad_words([documents[i] for i in shown])
        q = normalize(torch.tensor(np.array([questions[i] for i in asked], dtype=np.float32)) @ projection, dim=2)
        d = normalize(torch.tensor(words) @ projection, dim=2) * torch.tensor(mask)[:, :, None]
        similarity = torch.einsum("aqd,ntd->anqt", q, d).amax(3).sum(2) / COLBERT_QUERY_LENGTH
        loss = neighbour_loss(torch, similarity / temperature, y[asked], y[shown])
        optimizer.zero_grad()
        loss.backward()
        optimizer.step()
    return projection.detach().numpy()


def train_head(views, labels, weights):
    """Softmax classifier on the 2048-d BGE-M3 vectors: ``(coef, intercept)``."""
    from sklearn.linear_model import LogisticRegression

    model = LogisticRegression(C=10.0, class_weight="balanced", max_iter=1000)
    model.fit(views, labels, sample_weight=weights)
    return model.coef_, model.intercept_


def complaint_pairs(canonical_vectors, labels, weights, count):
    """Question / document index pairs for the cross-encoder: one with the same category, three without.

    Two of the wrong ones are the closest complaints of *another* category (the confusable cases), one is random.
    Near-identical sentences are not used as the right answer: they would teach nothing.
    """
    random = np.random.default_rng(SEED)
    similarity = canonical_vectors @ canonical_vectors.T
    questions, others = [], []
    for i in random.choice(len(labels), count, p=weights / weights.sum()):
        order = np.argsort(-similarity[i])
        order = order[order != i]
        same = order[(labels[order] == labels[i]) & (similarity[i][order] < 0.97)]
        different = order[labels[order] != labels[i]]
        questions += [i] * 4
        others += [random.choice(same[:80]), *random.choice(different[:40], 2, replace=False),
                   random.choice(different)]
    return np.array(questions), np.array(others)


def fine_tune_cross_encoder(model, tokenizer, texts, pairs, *, frozen=8, epochs=2, batch=8, max_length=64, log=print):
    """Fine-tune the top layers of the cross-encoder; the first ``frozen`` layers run once and are reused."""
    torch = _torch()
    questions, others = pairs
    groups = len(questions) // 4
    for parameter in model.parameters():
        parameter.requires_grad = False
    top = list(model.base_model.encoder.layer[frozen:])
    trained = [p for layer in top for p in layer.parameters()] + list(model.classifier.parameters())
    for parameter in trained:
        parameter.requires_grad = True
    model.eval()
    hidden, masks = [], []
    with torch.no_grad():
        for start in range(0, len(questions), 64):
            batch_q, batch_o = questions[start:start + 64], others[start:start + 64]
            encoded = tokenizer([texts[i] for i in batch_q], [texts[i] for i in batch_o], padding="max_length",
                                truncation=True, max_length=max_length, return_tensors="pt")
            hidden.append(model.base_model(**encoded, output_hidden_states=True).hidden_states[frozen].half())
            masks.append(encoded["attention_mask"])
    hidden, masks = torch.cat(hidden).view(groups, 4, max_length, -1), torch.cat(masks).view(groups, 4, max_length)
    log(f"  lower layers done ({groups} questions)")
    optimizer = torch.optim.AdamW(trained, lr=1e-4, weight_decay=0.01)
    total = epochs * -(-groups // batch)
    schedule = torch.optim.lr_scheduler.LambdaLR(
        optimizer, lambda step: min((step + 1) / 20, max(0.0, (total - step) / max(1, total - 20))))
    cross_entropy = torch.nn.functional.cross_entropy
    binary = torch.nn.functional.binary_cross_entropy_with_logits
    losses = []
    for _ in range(epochs):
        for picked in torch.randperm(groups).split(batch):
            mask = masks[picked].flatten(0, 1)
            length = int(mask.sum(1).max())
            state = hidden[picked].flatten(0, 1)[:, :length].float()
            attention = torch.zeros(len(state), 1, 1, length).masked_fill(
                mask[:, None, None, :length] == 0, torch.finfo(torch.float32).min)
            for layer in top:
                state = layer(state, attention)
                state = state[0] if isinstance(state, tuple) else state
            logits = model.classifier(state)[:, 0]
            target = torch.tensor([1.0, 0.0, 0.0, 0.0] * len(picked))
            loss = (cross_entropy(logits.view(-1, 4), torch.zeros(len(picked), dtype=torch.long))
                    + 0.3 * binary(logits, target))
            loss.backward()
            optimizer.step()
            schedule.step()
            optimizer.zero_grad()
            losses.append(float(loss.detach()))
    log(f"  loss {np.mean(losses[:20]):.2f} -> {np.mean(losses[-20:]):.2f}")
    return model


def precision_at(ordered_labels, wanted, k=5):
    """Share of the first ``k`` results that have the wanted category, averaged over the questions."""
    return float(np.mean([(np.asarray(row[:k]) == want).mean() for row, want in zip(ordered_labels, wanted)]))
