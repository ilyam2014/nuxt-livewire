<script setup lang="ts">
import { z } from 'zod'

defineProps<{ title: string }>()
const runs = state(0)
const message = state('Hello, world!')

async function generate() {
  stream('answer', '', { replace: true })
  stream('progress', 'Starting')
  await $validate(z.object({ message: z.string().trim().min(1, 'Enter a message.').max(80) }), { message: message.value })
  const parts = ['You wrote: ', message.value, '\n', 'Received ✓']
  for (const [index, chunk] of parts.entries()) {
    stream('answer', chunk)
    stream('progress', `${index + 1} / ${parts.length}`)
    await new Promise(resolve => setTimeout(resolve, 350))
  }
  runs.value++
}

const clear = action(() => {
  stream('answer', '', { replace: true })
  stream('progress', 'Ready')
}, { render: false })
</script>

<template>
  <section class="stream-example">
    <h2>{{ title }}</h2>
    <label>Message <input v-model="message" maxlength="80"></label>
    <button :disabled="$request.pending" @click="generate">Generate</button>
    <button :disabled="$request.pending" @click="clear">Clear</button>
    <p v-if="$errors.message?.[0]" role="alert">{{ $errors.message[0] }}</p>
    <p v-if="$request.error" role="alert">{{ $request.error }}</p>
    <p>Progress <span v-stream.replace="progress" /> <span v-if="$request.pending">Streaming…</span></p>
    <pre v-stream="answer" aria-live="polite" />
    <p>Completed: {{ runs }}</p>
  </section>
</template>

<style>
.stream-example {
  padding: 1.25rem;
  margin-bottom: 1rem;
  background: white;
  border: 1px solid #dfe5dc;
  border-radius: .75rem;
}
.stream-example h2 { margin-top: 0; }
.stream-example button, .stream-example input {
  font: inherit;
  padding: .5rem .75rem;
  margin: .25rem;
  border: 1px solid #aebfb4;
  border-radius: .5rem;
}
.stream-example button { background: #224e3e; color: white; cursor: pointer; }
.stream-example button:disabled { opacity: .6; cursor: wait; }
.stream-example pre {
  padding: 1rem;
  background: #f6f7f3;
  min-height: 3rem;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
