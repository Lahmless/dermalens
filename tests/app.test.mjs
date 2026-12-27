// 실행: node --test tests/*.test.mjs  (추가 설치 없음)
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

const source = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8')
const notebook = readFileSync(new URL('../training/MobileNet_training.ipynb', import.meta.url), 'utf8')

// 화면 요소와 TensorFlow.js를 최소한으로 흉내 내고, app.js는 고치지 않은 그대로 실행한다.
function load({ skin = 0.9, lesion = [0.1, 0.2, 0.05, 0.05, 0.4, 0.15, 0.05], pixel = 255, withTf = true } = {}) {
  const element = () => ({
    children: [], dataset: {}, textContent: '', addEventListener() {}, toggleAttribute() {}, classList: { toggle() {} },
    replaceChildren(...items) { this.children = items }, append(item) { this.children.push(item) },
  })
  const elements = {}
  const calls = { lesion: 0, inputs: [], disposed: 0, size: null }
  const tensor = (value) => ({
    resizeNearestNeighbor(size) { calls.size = size; return this }, toFloat() { return this }, expandDims() { return this },
    sub: (other) => tensor(value - other), div: (other) => tensor(value / other), value, dispose() { calls.disposed += 1 },
  })
  const model = (output, onPredict) => ({ predict(input) { calls.inputs.push(input.value); onPredict?.(); return { data: async () => output } } })
  const tf = {
    loadLayersModel: async (path) => (path.includes('skin-filter') ? model([skin]) : model(lesion, () => { calls.lesion += 1 })),
    browser: { fromPixels: () => tensor(pixel) }, scalar: (value) => value,
  }
  const context = vm.createContext({
    document: { querySelector: (key) => (elements[key] ??= element()), querySelectorAll: () => [], createElement: element },
    window: withTf ? { tf } : {}, tf, URL, Image: class {}, console,
  })
  vm.runInContext(source, context)
  return { calls, elements, run: (code) => vm.runInContext(code, context), list: () => elements['#prediction-list'].children.map((item) => item.textContent) }
}

async function predict(options) {
  const app = load(options)
  await app.run('loadModels()')
  await app.run('selectedImage = {}; runPrediction()')
  return app
}

test('클래스 순서가 학습 노트북과 같다', () => {
  const labels = Object.values(load().run('CLASS_LABELS')).map((label) => label.match(/\((\w+)\)/)[1])
  const trained = JSON.parse(notebook).cells.map((cell) => cell.source.join('')).join('\n').match(/cm_plot_labels = \[(.*?)\]/)[1]
  assert.deepEqual(labels, trained.split(',').map((label) => label.trim().replaceAll("'", '')))
})

test('확률이 높은 세 후보만 큰 순서로 보여 준다', async () => {
  const app = await predict()
  assert.deepEqual(app.list(), ['흑색종 (mel): 40.00%', '기저세포암 (bcc): 20.00%', '모반 / 점 (nv): 15.00%'])
})

test('피부가 아니라고 판정하면 병변 분류를 하지 않는다', async () => {
  const app = await predict({ skin: 0.49 })
  assert.equal(app.calls.lesion, 0)
  assert.match(app.list()[0], /피부 이미지로 판별되지 않아/)
})

test('필터 기준값 0.5는 통과로 본다', async () => {
  assert.equal((await predict({ skin: 0.5 })).calls.lesion, 1)
})

for (const [pixel, expected] of [[0, -1], [127.5, 0], [255, 1]]) {
  test(`픽셀 ${pixel}을 MobileNet 입력 ${expected}로 바꾼다`, async () => {
    const app = await predict({ pixel })
    assert.deepEqual(app.calls.inputs, [expected, expected])
    assert.deepEqual([...app.calls.size], [224, 224])
    assert.equal(app.calls.disposed, 1)
  })
}

test('TensorFlow.js가 없으면 오류 상태를 보여 준다', async () => {
  const app = load({ withTf: false })
  await app.run('loadModels()')
  assert.equal(app.elements['#runtime-status'].dataset.kind, 'error')
})
