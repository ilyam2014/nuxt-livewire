<script setup lang="ts">
import { z } from 'zod'

const recordId = lockedState(41)
const account = state({ role: 'reader' }, { locked: true })
const note = sessionState('preferences.note', '')
const saves = sessionState('preferences.saves', 0, { locked: true })
const compact = sessionState('preferences.compact', false)
const localCount = state(0)

async function save() {
  await $validate(z.object({ note: z.string().max(80, 'Use up to 80 characters.') }), { note: note.value })
  saves.value++
  localCount.value++
  recordId.value++
  account.value.role = 'editor'
}

function reset() {
  note.value = ''
  saves.value = 0
}

const increment = action(() => {
  saves.value++
}, { render: false })
</script>

<template>
  <main class="preferences">
    <h1>Session preferences</h1>
    <p>Record: {{ $state.recordId }} · Role: {{ $state.account.role }}</p>
    <label>Session note <input v-model="note"></label>
    <label><input v-model.live="compact" type="checkbox">Compact view</label>
    <button @click="save">Save</button>
    <button @click="reset">Reset</button>
    <button @click="increment">Record save</button>
    <p v-if="$errors.note?.[0]" role="alert">{{ $errors.note[0] }}</p>
    <p>Session saves: {{ $state.saves }} · Local saves: {{ localCount }}</p>
    <p>Saved note: {{ note || 'Empty' }}</p>
    <NuxtLink to="/preferences">Read preferences</NuxtLink>
    <p><NuxtLink to="/session-counters">Session counters</NuxtLink></p>
  </main>
</template>

<style>
.preferences button, .preferences input {
  font: inherit;
  padding: .5rem .75rem;
  margin-right: .5rem;
  border: 1px solid #aebfb4;
  border-radius: .5rem;
}
.preferences button {
  background: #224e3e;
  color: white;
  cursor: pointer;
}
</style>
