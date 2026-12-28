import { bankVersion, previousBankVersion, questionDatabase, questionIdAliases, questionOptionLetterMap } from './data/questions.js';
import { reviewTopics, scopeQuestionIds } from './data/review-scope.js';

const LETTERS = 'ABCDE';
const PAGE_SIZE = 40;
const STORAGE_KEY = `mayuan-progress-${bankVersion}`;
const PREVIOUS_STORAGE_KEY = `mayuan-progress-${previousBankVersion}`;
const TYPES = { all: '全部题型', single: '单选题', multiple: '多选题' };
const SCOPE_NAMES = { direct: '直接覆盖', partial: '部分覆盖', outside: '未覆盖' };
const REVIEW_LABELS = {
  updated: 'AI复核后修改',
  disputed: '存疑',
  'restored-e': '原表缺失 E 选项 · 已补录',
  'missing-e': '缺失 E 选项',
};
const questionsById = new Map(questionDatabase.map(question => [question.id, question]));
const mergedQuestionIds = new Set(Object.values(questionIdAliases));
const correctedAnswers = Object.fromEntries(questionDatabase
  .filter(question => question.answerBeforeCorrection)
  .map(question => [question.id, question.answer]));
const allIds = [...questionsById.keys()];
const scopeIds = Object.fromEntries(Object.entries(scopeQuestionIds).map(([scope, ids]) => [scope, new Set(ids)]));
for (const question of questionDatabase) {
  if (question.reviewCoverage) scopeIds[question.reviewCoverage].add(question.id);
}
const classifiedIds = Object.values(scopeIds).flatMap(ids => [...ids]);
const hasScopeData = classifiedIds.length === allIds.length && new Set(classifiedIds).size === allIds.length &&
  classifiedIds.every(id => questionsById.has(id));
const byId = id => document.getElementById(id);
const typeButtons = [...document.querySelectorAll('[data-type]')];
const scopeButtons = [...document.querySelectorAll('[data-scope]')];
const orderButtons = [...document.querySelectorAll('[data-order]')];

function canGrade(question) {
  return [...question.answer].every(letter => question.options[LETTERS.indexOf(letter)]);
}

function freshState() {
  return {
    mode: 'practice', order: 'sequence', scope: 'all', filters: { practice: 'all', review: 'all' },
    answers: {}, wrongIds: [], reviewIds: [], reviewAnswers: {}, randomIds: [], positions: {},
  };
}

function canonicalQuestionId(id) {
  return questionIdAliases[id] ?? id;
}

function validIds(values) {
  if (!Array.isArray(values)) return [];
  return [...new Set(values.map(canonicalQuestionId).filter(id => questionsById.has(id)))];
}

function validAnswers(answers, ids) {
  const allowedIds = new Set(ids);
  const mergedAnswers = {};
  for (const [savedId, choice] of Object.entries(answers ?? {})) {
    const originalId = Number(savedId);
    const id = canonicalQuestionId(originalId);
    if (!allowedIds.has(id)) continue;
    const question = questionsById.get(id);
    const letters = LETTERS.slice(0, question.options.length);
    if (!canGrade(question) || typeof choice !== 'string' || !choice ||
        [...choice].some(letter => !letters.includes(letter)) ||
        (question.type === '单选' && choice.length !== 1)) continue;
    const mappedLetters = questionOptionLetterMap[originalId] ?? letters;
    const selected = [...choice].map(letter => mappedLetters[letters.indexOf(letter)]);
    const normalized = [...new Set(selected)].sort().join('');
    if (!mergedAnswers[id] || normalized === question.answer) mergedAnswers[id] = normalized;
  }
  return mergedAnswers;
}

function readState() {
  const next = freshState();
  try {
    const current = localStorage.getItem(STORAGE_KEY);
    const saved = JSON.parse(current ?? localStorage.getItem(PREVIOUS_STORAGE_KEY));
    if (!saved) return next;
    next.mode = saved.mode === 'review' ? 'review' : 'practice';
    next.order = saved.order === 'random' ? 'random' : 'sequence';
    if (hasScopeData && Object.hasOwn(scopeIds, saved.scope)) next.scope = saved.scope;
    for (const mode of ['practice', 'review']) {
      if (Object.hasOwn(TYPES, saved.filters?.[mode])) next.filters[mode] = saved.filters[mode];
    }
    next.answers = validAnswers(saved.answers, allIds);
    next.wrongIds = validIds(saved.wrongIds).filter(id => canGrade(questionsById.get(id)));
    next.reviewIds = validIds(saved.reviewIds).filter(id => canGrade(questionsById.get(id)));
    next.reviewAnswers = validAnswers(saved.reviewAnswers, next.reviewIds);
    next.randomIds = validIds(saved.randomIds);
    if (saved.positions && typeof saved.positions === 'object') {
      next.positions = Object.fromEntries(Object.entries(saved.positions)
        .map(([key, id]) => [key, canonicalQuestionId(id)]));
    }
    const wrongIds = new Set(next.wrongIds);
    for (const { id, answer, previousAnswer, answerBeforeCorrection } of questionDatabase) {
      if (next.mode === 'review' && mergedQuestionIds.has(id) && next.reviewAnswers[id] === answer) {
        wrongIds.delete(id);
      }
      let oldAnswer = current === null ? previousAnswer : undefined;
      if (answerBeforeCorrection) {
        oldAnswer = saved.correctedAnswers?.[id] ?? answerBeforeCorrection;
      }
      if (!oldAnswer || oldAnswer === answer) continue;
      const choice = next.reviewAnswers[id] ?? next.answers[id];
      if (choice === answer) wrongIds.delete(id);
      else if (choice === oldAnswer) wrongIds.add(id);
    }
    next.wrongIds = [...wrongIds];
  } catch {
    return freshState();
  }
  return next;
}

const state = readState();
let queue = [];
let index = 0;
let mapPage = 0;
const draft = new Set();

function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...state, correctedAnswers }));
  } catch {
    byId('storage-note').textContent = '当前浏览器无法保存进度';
  }
}

function shuffle(ids) {
  const result = [...ids];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function positionKey(order = state.order) {
  const key = `${state.mode}/${state.filters[state.mode]}/${order}`;
  return state.mode === 'practice' && state.scope !== 'all' ? `${key}/${state.scope}` : key;
}

function activeAnswers() {
  return state.mode === 'review' ? state.reviewAnswers : state.answers;
}

function rebuildQueue() {
  if (state.order === 'random' && state.randomIds.length !== allIds.length) {
    state.randomIds = shuffle(allIds);
  }
  const ids = state.order === 'random' ? state.randomIds : allIds;
  const reviewIds = new Set(state.reviewIds);
  const allowedScopeIds = state.mode === 'practice' ? scopeIds[state.scope] : undefined;
  const filter = state.filters[state.mode];
  queue = ids.map(id => questionsById.get(id)).filter(question => {
    if (state.mode === 'review' && !reviewIds.has(question.id)) return false;
    if (allowedScopeIds && !allowedScopeIds.has(question.id)) return false;
    return filter === 'all' || `${question.type}题` === TYPES[filter];
  });
  index = Math.max(0, queue.findIndex(question => question.id === state.positions[positionKey()]));
  mapPage = Math.floor(index / PAGE_SIZE);
  draft.clear();
  byId('jump-error').hidden = true;
  byId('jump-number').value = '';
  render();
  persist();
}

function showQuestionAt(target) {
  if (target < 0 || target >= queue.length) return;
  index = target;
  state.positions[positionKey()] = queue[index].id;
  mapPage = Math.floor(index / PAGE_SIZE);
  draft.clear();
  byId('jump-error').hidden = true;
  render();
  const stem = byId('question-stem');
  stem.focus({ preventScroll: true });
  stem.scrollIntoView({ block: 'nearest' });
  persist();
}

function updateToggle(button, selected) {
  button.setAttribute('aria-pressed', String(selected));
}

function render() {
  const reviewing = state.mode === 'review';
  updateToggle(byId('practice-mode'), !reviewing);
  updateToggle(byId('review-mode'), reviewing);
  byId('wrong-count').textContent = state.wrongIds.length;
  byId('page-title').textContent = reviewing ? '错题本' : '马克思主义基本原理';
  byId('bank-description').textContent = reviewing
    ? `${state.wrongIds.length} 道待复习 · 重做答对后自动移出错题本`
    : bankDescription;
  byId('scope-picker').hidden = reviewing || !hasScopeData;
  scopeButtons.forEach(button => updateToggle(button, button.dataset.scope === state.scope));
  typeButtons.forEach(button => updateToggle(button, button.dataset.type === state.filters[state.mode]));
  orderButtons.forEach(button => updateToggle(button, button.dataset.order === state.order));
  byId('order-controls').hidden = reviewing && queue.length === 0;

  const question = queue[index];
  byId('question-card').hidden = !question;
  byId('empty-card').hidden = Boolean(question);
  byId('question-map').hidden = !question;
  byId('position').textContent = question ? `第 ${index + 1} / ${queue.length} 题` : '0 题';
  if (question) renderQuestion(question);
  else renderEmpty();
  renderOverview();
  renderMap();
}

function renderEmpty() {
  if (state.mode === 'practice') {
    byId('empty-title').textContent = '当前分区没有这个题型';
    byId('empty-detail').textContent = '切换题型即可继续练习。';
    byId('empty-action').textContent = '查看全部题型';
    return;
  }
  const hasReviewQuestions = state.reviewIds.length > 0;
  byId('empty-title').textContent = hasReviewQuestions ? '当前题型没有错题' : '错题本还是空的';
  byId('empty-detail').textContent = hasReviewQuestions
    ? '切换到全部题型即可查看本轮错题。'
    : '在题库练习中答错的题会自动收录到这里。';
  byId('empty-action').textContent = hasReviewQuestions ? '查看全部错题' : '返回题库练习';
}

function renderQuestion(question) {
  const choice = activeAnswers()[question.id];
  const gradable = canGrade(question);
  const multiple = question.type === '多选';
  byId('question-type').textContent = `${question.type}题`;
  byId('question-type').classList.toggle('is-multiple', multiple);
  byId('source-id').textContent = `题库 #${String(question.id).padStart(3, '0')}`;
  const reviewTag = byId('question-review');
  const reviewLabel = REVIEW_LABELS[question.reviewStatus];
  reviewTag.hidden = !reviewLabel;
  reviewTag.textContent = reviewLabel ?? '';
  reviewTag.dataset.status = question.reviewStatus ?? '';
  byId('question-stem').textContent = question.stem;
  const source = byId('question-source');
  source.hidden = !question.source;
  source.textContent = question.source
    ? `考点 ${reviewTopics[question.reviewTopic - 1]} · 出处 ${question.source} · 答案 ${question.answerSource}`
    : '';
  const instruction = !gradable ? '原题缺少选项 E，本题仅供参考。'
    : multiple ? '选择所有正确选项，然后提交答案。' : '选择一项后自动判题。';
  let reviewNote = '';
  if (question.examKeyMayDiffer) reviewNote = '按现有题面修订，旧机考答案可能不同。';
  if (question.reviewStatus === 'disputed') reviewNote = '暂按原题库答案判分。';
  if (question.reviewStatus === 'missing-e' && gradable) reviewNote = '本题暂按单选练习。';
  byId('question-instruction').textContent = `${reviewNote}${instruction}`;

  byId('options').replaceChildren(...question.options.map((text, i) => {
    const letter = LETTERS[i];
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'option';
    button.dataset.letter = letter;
    button.disabled = Boolean(choice) || !gradable;

    const tag = document.createElement('span');
    tag.className = 'option-letter';
    tag.textContent = letter;
    const label = document.createElement('span');
    label.className = 'option-text';
    label.textContent = text;
    button.append(tag, label);

    if (choice) {
      const correct = question.answer.includes(letter);
      const selected = choice.includes(letter);
      button.classList.toggle('is-correct', correct);
      button.classList.toggle('is-incorrect', selected && !correct);
      if (correct || selected) {
        const status = document.createElement('span');
        status.className = 'option-state';
        status.textContent = correct ? '正确选项' : '你的选择';
        button.append(status);
      }
    } else if (multiple && gradable) {
      button.setAttribute('aria-pressed', 'false');
    }
    return button;
  }));

  const feedback = byId('answer-feedback');
  feedback.hidden = !choice && gradable;
  feedback.classList.toggle('is-correct', choice === question.answer);
  feedback.classList.toggle('is-incorrect', Boolean(choice) && choice !== question.answer);
  byId('feedback-title').textContent = !gradable ? '仅供参考' : choice === question.answer ? '回答正确' : '回答错误';
  const answerText = [...question.answer].join('、');
  byId('feedback-detail').textContent = choice && choice !== question.answer
    ? `你选了 ${[...choice].join('、')} · 题库答案 ${answerText}` : `题库答案 ${answerText}`;

  byId('previous-question').disabled = index === 0;
  byId('next-question').replaceChildren(index === queue.length - 1 ? '查看小结' : '下一题 →');
  const submit = byId('submit-answer');
  submit.hidden = !multiple || Boolean(choice) || !gradable;
  submit.disabled = draft.size === 0;
  byId('next-question').classList.toggle('primary', submit.hidden);
  byId('next-question').classList.toggle('secondary', !submit.hidden);
}

function choose(letter) {
  const question = queue[index];
  const button = byId('options').querySelector(`[data-letter="${letter}"]`);
  if (!question || !button || button.disabled || activeAnswers()[question.id]) return;

  if (question.type === '单选') {
    grade(letter);
    return;
  }
  const selected = !draft.delete(letter);
  if (selected) draft.add(letter);
  button.classList.toggle('is-selected', selected);
  updateToggle(button, selected);
  byId('submit-answer').disabled = draft.size === 0;
}

function grade(choice) {
  const question = queue[index];
  if (!choice || !question || activeAnswers()[question.id] || !canGrade(question)) return;
  activeAnswers()[question.id] = choice;
  const wrongIds = new Set(state.wrongIds);
  if (choice !== question.answer) wrongIds.add(question.id);
  else if (state.mode === 'review') wrongIds.delete(question.id);
  state.wrongIds = [...wrongIds];
  state.positions[positionKey()] = question.id;
  draft.clear();
  render();
  byId('next-question').focus({ preventScroll: true });
  persist();
}

function getStats() {
  const answers = activeAnswers();
  const gradable = queue.filter(canGrade);
  const answered = gradable.filter(question => answers[question.id]);
  const correct = answered.filter(question => answers[question.id] === question.answer).length;
  return {
    total: gradable.length,
    answered: answered.length,
    correct,
    accuracy: answered.length ? `${Math.round(100 * correct / answered.length)}%` : '—',
  };
}

function renderOverview() {
  const stats = getStats();
  byId('answered-count').textContent = stats.answered;
  byId('answered-total').textContent = ` / ${stats.total}`;
  byId('accuracy').textContent = stats.accuracy;
  byId('progress').max = Math.max(stats.total, 1);
  byId('progress').value = stats.answered;
  byId('show-summary').disabled = queue.length === 0;
  byId('reset-practice').hidden = state.mode === 'review';
  byId('reset-practice').disabled = stats.answered === 0;
}

function renderMap() {
  const start = mapPage * PAGE_SIZE;
  const end = Math.min(start + PAGE_SIZE, queue.length);
  const answers = activeAnswers();
  byId('map-grid').replaceChildren(...queue.slice(start, end).map((question, offset) => {
    const button = document.createElement('button');
    button.className = 'map-cell';
    button.type = 'button';
    button.textContent = question.id;
    button.dataset.target = start + offset;
    let status = '未答';
    if (!canGrade(question)) {
      status = '仅供参考';
      button.classList.add('is-reference');
    } else if (answers[question.id]) {
      const correct = answers[question.id] === question.answer;
      status = correct ? '答对' : '答错';
      button.classList.add(correct ? 'is-correct' : 'is-incorrect');
    }
    button.setAttribute('aria-label', `题库第 ${question.id} 题，${status}`);
    if (start + offset === index) button.setAttribute('aria-current', 'step');
    return button;
  }));
  byId('map-range').textContent = queue.length ? `${start + 1}–${end} / ${queue.length}` : '';
  byId('map-back').disabled = mapPage === 0;
  byId('map-forward').disabled = end === queue.length;
}

function openMode(mode) {
  if (state.mode === mode) return;
  state.mode = mode;
  if (mode === 'review') {
    state.reviewIds = [...state.wrongIds];
    state.reviewAnswers = {};
    state.filters.review = 'all';
    for (const key of Object.keys(state.positions)) {
      if (key.startsWith('review/')) delete state.positions[key];
    }
  }
  rebuildQueue();
}

function showSummary() {
  if (!queue.length) return;
  const { total, answered, correct, accuracy } = getStats();
  const reference = queue.length - total;
  const context = [TYPES[state.filters[state.mode]], `${total} 道可作答`];
  if (state.mode === 'practice' && state.scope !== 'all') context.unshift(SCOPE_NAMES[state.scope]);
  if (reference) context.push(`${reference} 道仅供参考`);
  byId('summary-context').textContent = context.join(' · ');
  byId('summary-answered').textContent = `${answered} / ${total}`;
  byId('summary-correct').textContent = correct;
  byId('summary-accuracy').textContent = accuracy;
  byId('summary-continue').hidden = answered >= total;
  byId('summary-dialog').showModal();
}

function nextQuestion() {
  if (index + 1 < queue.length) showQuestionAt(index + 1);
  else showSummary();
}

const singles = questionDatabase.filter(question => question.type === '单选').length;
const bankDescription = `${allIds.length} 道选择题 · ${singles} 道单选 · ${allIds.length - singles} 道多选`;

byId('practice-mode').addEventListener('click', () => openMode('practice'));
byId('review-mode').addEventListener('click', () => openMode('review'));
byId('empty-action').addEventListener('click', () => {
  if (state.mode === 'practice' || state.reviewIds.length) {
    state.filters[state.mode] = 'all';
    rebuildQueue();
  } else {
    openMode('practice');
  }
});

for (const button of scopeButtons) {
  const { scope } = button.dataset;
  button.querySelector('.scope-count').textContent = scope === 'all' ? allIds.length : scopeIds[scope].size;
  button.addEventListener('click', () => {
    if (state.scope === scope) return;
    state.scope = scope;
    rebuildQueue();
  });
}

for (const button of typeButtons) {
  button.addEventListener('click', () => {
    if (state.filters[state.mode] === button.dataset.type) return;
    state.filters[state.mode] = button.dataset.type;
    rebuildQueue();
  });
}
for (const button of orderButtons) {
  button.addEventListener('click', () => {
    if (state.order === button.dataset.order) return;
    state.order = button.dataset.order;
    rebuildQueue();
  });
}

byId('options').addEventListener('click', event => {
  const letter = event.target.closest('[data-letter]')?.dataset.letter;
  if (letter) choose(letter);
});
byId('submit-answer').addEventListener('click', () => grade([...draft].sort().join('')));
byId('previous-question').addEventListener('click', () => showQuestionAt(index - 1));
byId('next-question').addEventListener('click', nextQuestion);
byId('show-summary').addEventListener('click', showSummary);
byId('summary-return').addEventListener('click', () => byId('summary-dialog').close());
byId('summary-continue').addEventListener('click', () => {
  const answers = activeAnswers();
  const unanswered = question => canGrade(question) && !answers[question.id];
  const next = queue.findIndex((question, i) => i > index && unanswered(question));
  byId('summary-dialog').close();
  showQuestionAt(next === -1 ? queue.findIndex(unanswered) : next);
});

byId('reset-practice').addEventListener('click', () => {
  if (!window.confirm('重练当前题目？这会清空当前筛选范围的已答记录。')) return;
  for (const question of queue) delete state.answers[question.id];
  for (const order of ['sequence', 'random']) delete state.positions[positionKey(order)];
  rebuildQueue();
});

byId('map-grid').addEventListener('click', event => {
  const target = event.target.closest('[data-target]');
  if (target) showQuestionAt(Number(target.dataset.target));
});
byId('map-back').addEventListener('click', () => { mapPage -= 1; renderMap(); });
byId('map-forward').addEventListener('click', () => { mapPage += 1; renderMap(); });
byId('jump-form').addEventListener('submit', event => {
  event.preventDefault();
  const input = byId('jump-number');
  const id = canonicalQuestionId(input.valueAsNumber);
  const target = queue.findIndex(question => question.id === id);
  const error = byId('jump-error');
  if (target === -1) {
    error.textContent = '当前练习范围内没有这个题号。';
    error.hidden = false;
    input.focus();
    return;
  }
  input.value = '';
  showQuestionAt(target);
});
byId('jump-number').addEventListener('input', () => { byId('jump-error').hidden = true; });

document.addEventListener('keydown', event => {
  const target = event.target;
  if (!queue.length || byId('summary-dialog').open || event.repeat || event.altKey || event.ctrlKey ||
      event.metaKey || event.isComposing || !(target instanceof Element) ||
      target.closest('input, textarea, select, [contenteditable]')) return;
  const letter = event.key.toUpperCase();
  if (letter.length === 1 && LETTERS.includes(letter)) choose(letter);
  else if (event.key === 'ArrowLeft') showQuestionAt(index - 1);
  else if (event.key === 'ArrowRight') nextQuestion();
  else if (event.key === 'Enter' && draft.size && target.closest('.option')) {
    grade([...draft].sort().join(''));
  } else if (event.key === 'Enter' && !target.closest('button, a, summary')) {
    if (draft.size) grade([...draft].sort().join(''));
    else nextQuestion();
  } else return;
  event.preventDefault();
});

byId('jump-number').max = Math.max(...allIds, ...Object.keys(questionIdAliases).map(Number));
byId('question-map').open = !matchMedia('(max-width: 850px)').matches;
byId('study-layout').hidden = false;
rebuildQueue();
