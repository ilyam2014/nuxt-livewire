<script setup lang="ts">
type Entry = { id: string, value: string | number }

const count = state(1)
const test = state<Entry[]>(['a', 'b', 'c'].map(value => ({ id: value, value })))
const serverEntryCount = computed(() => test.value.length)
const entry = state('')
const liveNote = state('')
const noteOnServer = computed(() => liveNote.value)

function increment() {
  count.value++
}

function addTestValue(value: string | number = Math.random()) {
  $state.test.push({ id: crypto.randomUUID(), value })
}

function removeTestValue(id: string) {
  $state.test = $state.test.filter((item: Entry) => item.id !== id)
}

function addFromInput() {
  const value = $state.entry
  if (!value) return

  addTestValue(value)
  $state.entry = ''
}
</script>

<template>
  <main>
    <p aria-live="polite">Server count: {{ count }}</p>
    <form @submit.prevent="increment">
      <button type="submit">Increment</button>
    </form>
    <div>
      <ul>
        <li v-for="item in test" :key="item.id">
          {{ item.value }}
          <button type="button" @click="removeTestValue(item.id)">Remove</button>
        </li>
      </ul>
      <label>
        Entry
        <input type="text" v-model.trim="entry" @keyup.enter="addFromInput">
      </label>
      <button type="button" @click="addTestValue()">Add random entry</button>
      <p>Entries seen by server: {{ serverEntryCount }}</p>
      <p>Submitted entry <output>{{ entry || '—' }}</output></p>
    </div>
    <label>
      Live note
      <input type="text" v-model.live.debounce.500ms="$state.liveNote">
    </label>
    <p>{{ entry }}</p>
    <p>Live note on server <output>{{ noteOnServer || '—' }}</output></p>
  </main>
</template>
