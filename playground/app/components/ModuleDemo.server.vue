<script setup lang="ts">
import EntryPreview from './EntryPreview.vue'
import ModuleSummary from './ModuleSummary.server.vue'

type Entry = { id: string, value: string | number }

const count = state(1)
const test = state<Entry[]>(['a', 'b', 'c'].map(value => ({ id: value, value })))
const serverEntryCount = computed(() => test.value.length)
const entry = state('')
const liveNote = state('')
const noteOnServer = computed(() => liveNote.value)
const browserCrypto = globalThis.crypto

function increment() {
  count.value++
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
          <button type="button" @click="$state.test = $state.test.filter((entryItem: Entry) => entryItem.id !== item.id)">Remove</button>
        </li>
      </ul>
      <label>
        Entry
        <input type="text" v-model.trim="entry" @keyup.enter="() => {
          if (!$state.entry) return
          $state.test.push({ id: browserCrypto.randomUUID(), value: $state.entry })
          $state.entry = ''
        }">
      </label>
      <button type="button" @click="$state.test.push({ id: browserCrypto.randomUUID(), value: Math.random() })">Add random entry</button>
      <EntryPreview label="Live preview (SSR)" :entry="entry" :entry-count="serverEntryCount" />

      <label>Live note <input v-model.live="liveNote"></label>
      <p>Server note: {{ noteOnServer }}</p>

      <ModuleSummary :entry-count="serverEntryCount" :submitted-entry="entry" />
    </div>

  </main>
</template>
