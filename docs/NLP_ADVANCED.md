# Advanced text model and complaint search

`TEXT_MODE=advanced` switches the description of a complaint from the light TF-IDF model to a combination of TF-IDF,
text mining and four pretrained language models. The same models power the **Ask about complaints** page
(`/admin/ask`, `/officer/ask`). Everything runs on this server's CPU. No text is sent to another service and there is
no paid API.

## What each part does

| Part | Role here | What was trained |
|---|---|---|
| TF-IDF | Kept. Votes on the category and finds exact words, names and numbers | Yes, on all labelled complaints |
| Text mining | Mined topics (NMF) and the terms typical of each category vote on the category | Yes |
| BGE-M3 | Reads the meaning in 100+ languages, including every Indian script used here | A projection and a classifier on top; the network itself stays as published |
| SPLADE | Finds related words the citizen did not write | An importance factor for each word |
| ColBERTv2 | Compares two texts word by word | Its 768 → 128 projection, continued from the published weights |
| RRF | Merges the four rankings into one | Nothing: it is a formula, `Σ weight / (60 + rank)` |
| Cross-encoder | Reads two texts together and orders the best 20 results | Top 4 layers fine-tuned on 700 complaint questions; the lower layers stay as published |
| GraphRAG | A graph of categories, departments, areas and words, with groups that belong together | Nothing: it is built from the stored complaints |
| Agentic RAG | Plans which tools a question needs, checks the result, widens the search when nothing is found | Nothing: it follows rules |

Fine-tuning all 568 million weights of BGE-M3 needs a GPU, so only small layers on top of the big networks are trained.
The measurements below show what that brings.

## Results

**Cross-validation** on 338 naturally worded complaints. The model never saw the sentences it is scored on, and
translations of one sentence stay together.

| Voter | All | English and romanised | Indian scripts |
|---|---|---|---|
| TF-IDF (logistic regression + neural network) | 78.1 % | 73.1 % | 85.1 % |
| TF-IDF + text mining (the light model) | 79.0 % | 74.1 % | 85.8 % |
| BGE-M3 classifier | 89.1 % | 83.8 % | 96.5 % |
| 10 most similar complaints, published models | 82.5 % | 79.7 % | 86.5 % |
| 10 most similar complaints, trained layers | 90.5 % | 87.8 % | 94.3 % |
| **All together (`TEXT_MODE=advanced`)** | **91.7 %** | **89.8 %** | **94.3 %** |

**Challenge sets**, never used for training or for choosing anything:

| Model | 90 English / romanised | 108 in Indian scripts |
|---|---|---|
| Before this work (TF-IDF ensemble 1.2) | 91.1 % | 72.2 % |
| Light model now (TF-IDF + text mining 1.3) | 92.2 % | 76.9 % |
| **Advanced** | **97.8 %** (88 of 90) | **99.1 %** (107 of 108) |

**Search**: share of the first five results that have the right category.

| Method | Published | Trained |
|---|---|---|
| TF-IDF | 55.3 % | 55.3 % |
| BGE-M3 | 76.5 % | 90.9 % |
| SPLADE | 67.3 % | 72.0 % |
| ColBERTv2 | 65.6 % | 75.3 % |
| RRF of all four | 72.0 % | 87.7 % |

The cross-encoder was measured separately, on one held-out fold (68 questions, first five results):

| Order of the results | Precision@5 |
|---|---|
| Fusion only (RRF) | 0.829 |
| + published cross-encoder | 0.868 |
| + fine-tuned cross-encoder | **0.874** |

Adding a cross-encoder helps. The fine-tuning itself adds only about 2 correct results out of 340, which is
too small to call a real improvement. The fine-tuned version is in use because it was not worse. The file in use
was then trained again on all the data, so that exact file has no held-out score of its own.

### How far to trust these numbers

* No complaint in the training or test sets was written by a real citizen. The natural complaints and the templates
  were written with an AI assistant, so real descriptions will probably score lower. The cross-validation figure
  (about 92 %) is the more careful estimate.
* The training sentences were compared with the challenge sentences. Without any natural sentence close in meaning to
  a test sentence (similarity 0.70 or more), the BGE-M3 classifier alone still scores 95.6 % and 95.4 %; trained on
  the templates only, 94.4 % and 95.4 %. The gain does not come from memorised test sentences.
* BGE-M3 alone finds slightly better results than the RRF mix (90.9 % against 87.7 %). The mix is kept because it also
  finds exact names, numbers and rare words, which this measurement does not reward.
* "Right category" is a stand-in for "useful result". Nobody has rated the search results by hand yet.
* The cross-encoder does not vote on the category, because it did not improve it in the tests.

## Switch it on

```powershell
cd backend
venv\Scripts\pip install -r requirements-ml.txt
venv\Scripts\python scripts\setup_rag_models.py     # once: about 1.4 GB download
# backend/.env:  TEXT_MODE=advanced   then restart the API
```

| | Light model | Advanced |
|---|---|---|
| Extra memory | none | about 1 GB |
| Time per description | a few ms | 0.1 to 0.4 s on a 6-thread laptop |
| Disk | 10 MB | 0.95 GB in `ml_models/rag/` (plus the download cache) |

When a file is missing, the API falls back to the light model and says why in `fallback_reason`. `MODEL_MODE` does not
change: photos follow `VISION_MODE`, sentiment and duplicates follow `MODEL_MODE`.

## How a description is classified

```mermaid
flowchart LR
    text["Description"] --> prep["Preprocessor<br/>own words + English normalised"]
    prep --> tfidf["TF-IDF<br/>20 %"]
    prep --> mining["Text mining<br/>10 %"]
    prep --> bge["BGE-M3 classifier<br/>35 %"]
    prep --> search["TF-IDF, BGE-M3, SPLADE, ColBERTv2<br/>merged with RRF"]
    search --> similar["10 most similar labelled complaints vote<br/>35 %"]
    tfidf & mining & bge & similar --> vote["Weighted vote"] --> keywords["Category keywords"] --> category["Category"]
```

SPLADE and ColBERTv2 only know English. They receive the normalised text ("gaddha" and "గుంత" are both "pothole").
BGE-M3 gets the citizen's own words and the normalised text. `component_probabilities` shows each vote and
`similar_examples` the closest labelled complaints.

## Ask about complaints

`POST /api/ai/assistant/` with `{"question": "..."}` (officers and administrators).

1. **Understand**: category, area, department, period, status and the kind of answer. Small spelling mistakes in area
   names are accepted. Questions may be English, Hinglish, romanised Telugu or an Indian script.
2. **Act**: hybrid search, counting, and the knowledge graph, depending on the question.
3. **Check**: when nothing matches, one condition at a time is dropped (period, status, area, department). The answer
   says what was left out.
4. **Answer**: sentences built from counted facts, with the complaint numbers behind them and the steps taken.

Limits: no language model writes the answers, so it cannot chat or explain causes, and it answers in English. It only
knows the stored complaints (the 2,000 most recent). Officers only get answers from the complaints they can already
open. "Resolved last month" uses the day a complaint was resolved; every other period uses the day it was reported.

Without `TEXT_MODE=advanced` the page works with TF-IDF search only. The first question after switching to advanced
prepares the stored complaints for search, at most 15 seconds per question, until all are done. The vectors are kept in
`ml_models/rag/complaint_vectors.npz` without any text, and that file is ignored by git.

## Train again

After changing the labelled complaints or the word lists:

```powershell
venv\Scripts\python scripts\train_text_classifier.py --mode demo          # light model
venv\Scripts\python scripts\train_rag_models.py --step layers             # 10 to 20 minutes
venv\Scripts\python scripts\train_rag_models.py --step cross-encoder      # about 10 minutes
venv\Scripts\python scripts\train_rag_models.py --step evaluate           # challenge sets -> report_advanced.json
```

| File | Content |
|---|---|
| `ai/nlp/data/natural_corpus.csv` | 338 naturally worded complaints in eight language varieties |
| `ai/rag/encoders.py`, `adapters.py` | the four models and the trained layers |
| `ai/rag/fusion.py`, `index.py` | RRF and the hybrid search |
| `ai/rag/text_model.py` | the advanced classifier |
| `ai/rag/graph.py`, `agent.py` | GraphRAG and the agent |
| `ai/rag/training.py`, `scripts/train_rag_models.py` | training and measurements |
| `ml_models/rag/adapters.npz`, `corpus_vectors.npz` | trained layers and vectors of the labelled complaints |
| `ml_models/nlp/report_advanced.json` | all results |

## Models and licences

| Model | Licence |
|---|---|
| `BAAI/bge-m3` (ONNX export `Xenova/bge-m3`) | MIT |
| `prithivida/Splade_PP_en_v1` | Apache-2.0 |
| `colbert-ir/colbertv2.0` (ONNX export `Xenova/colbertv2.0`) | MIT |
| `cross-encoder/mmarco-mMiniLMv2-L12-H384-v1` | Apache-2.0 |

The better-known SPLADE models from Naver were not used: their licence does not allow commercial use.
