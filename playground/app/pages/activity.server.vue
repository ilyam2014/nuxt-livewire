<script setup lang="ts">
import { z } from 'zod'

const schema = z.object({ message: z.string().trim().min(1, 'Enter a message.').max(120) })
const message = state('')
const previous = state('')
const updates = state(0)
const ticks = state(0)
const rendered = ref('')

onInit(() => { message.value = 'Hello' })
onHydrate(() => { updates.value++ })
onStateUpdating(async (key, value) => {
  if (key !== 'message') return
  await $validate(schema, { message: value })
  previous.value = message.value
})
onStateUpdated((key) => {
  if (key === 'message') message.value = message.value.trim()
})
onRendering(() => { rendered.value = new Date().toISOString().slice(11, 19) })

function publish() {
  if (message.value) dispatch('message-published', message.value)
}

function tick() {
  ticks.value++
}
</script>

<template>
  <main class="activity">
    <h1>Server activity</h1>
    <form @submit.prevent="publish">
      <label>Message <input v-model="message" maxlength="120"></label>
      <button :disabled="$request.pending">Publish</button>
    </form>
    <p v-if="$errors.message?.[0]" role="alert">{{ $errors.message[0] }}</p>
    <p>Previous message: {{ previous || '—' }}</p>
    <p v-poll.5s.visible="tick">
      Last render: {{ rendered }} UTC · Updates: {{ updates }} · Polls: {{ ticks }}
    </p>
    <ActivitySummary />
  </main>
</template>

<style scoped>
.activity form {
  display: flex;
  flex-wrap: wrap;
  gap: .75rem;
}

.activity input,
.activity button {
  font: inherit;
  padding: .5rem .75rem;
  border: 1px solid #aebfb4;
  border-radius: .5rem;
}

.activity button {
  background: #224e3e;
  color: white;
  cursor: pointer;
}
</style>
