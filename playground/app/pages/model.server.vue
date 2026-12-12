<script setup lang="ts">
import { z } from 'zod'

const order = state({ title: 'Notebook', units: 2 })
const saved = state('')
const updates = state(0)
const delayed = state(1)

onStateUpdated(key => {
  if (key === 'order') updates.value++
})

function reset() {
  order.value = { title: 'Notebook', units: 2 }
}

function save() {
  saved.value = `${order.value.title} × ${order.value.units}`
}

function exportOrder() {
  download('order.json', JSON.stringify(order.value), 'application/json')
}

const exportBytes = action(() => {
  download('sample.bin', new Uint8Array([0, 1, 128, 255]))
}, { render: false })

async function checkout() {
  await $validate(z.object({ title: z.string().trim().min(1, 'Enter an item name.') }), order.value)
  redirect('/actions?source=order', { replace: true })
}
</script>

<template>
  <main class="order-example">
    <h1>Two-way binding</h1>
    <label>Parent name <input v-model="order.title"></label>
    <p>Units in parent: {{ order.units }}</p>
    <p>Server updates: {{ updates }}</p>
    <LineEditor v-model.live="order.units" v-model:title="order.title" />
    <p v-if="$errors.title?.[0]" role="alert">{{ $errors.title[0] }}</p>
    <button @click="save">Save order</button>
    <button @click="reset">Reset</button>
    <button @click="exportOrder">Download JSON</button>
    <button @click="exportBytes">Download binary</button>
    <button @click="checkout">Continue</button>
    <p>Saved: {{ saved || '—' }}</p>
    <details>
      <summary>Deferred editor</summary>
      <p>Second quantity: {{ delayed }}</p>
      <LineEditor defer v-model="delayed" />
    </details>
  </main>
</template>

<style>
.order-example button, .order-example input {
  font: inherit;
  padding: .5rem .75rem;
  margin: .25rem;
  border: 1px solid #aebfb4;
  border-radius: .5rem;
}
.order-example button {
  background: #224e3e;
  color: white;
  cursor: pointer;
}
.order-example .line-editor {
  padding: 1rem;
  margin-bottom: 1rem;
  border: 1px solid #dfe5dc;
  border-radius: .75rem;
  background: white;
}
.order-example h2 {
  margin: 0 0 .75rem;
}
</style>
