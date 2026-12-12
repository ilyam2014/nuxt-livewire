<script setup lang="ts">
import { z } from 'zod'

const attachments = upload()
const receipt = state<Array<{ name: string, bytes: number, checksum: string }>>([])
const schema = z.object({
  attachments: z.array(z.file()).min(1, 'Select at least one file.')
    .refine(files => files.every(file => file.size <= 2 * 1024 * 1024), 'Each file must fit within 2 MiB.'),
})

async function submitFiles() {
  const { attachments: files } = await $validate(schema, { attachments: attachments.value })
  receipt.value = await Promise.all(files.map(async (file) => {
    const hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
    return { name: file.name, bytes: file.size, checksum: Buffer.from(hash).toString('hex') }
  }))
}
</script>

<template>
  <section class="data-panel" aria-labelledby="upload-heading">
    <h2 id="upload-heading">File checksums</h2>
    <form class="controls" @submit.prevent="submitFiles">
      <label>
        Files up to 2 MiB each
        <input v-model="attachments" type="file" multiple>
      </label>
      <button type="submit" :disabled="$request.pending">Upload</button>
    </form>
    <p v-if="$errors.attachments?.[0]" role="alert">{{ $errors.attachments[0] }}</p>
    <p v-if="$request.error" role="alert">{{ $request.error }}</p>
    <ul v-if="receipt.length" aria-live="polite">
      <li v-for="file in receipt" :key="file.name + file.checksum">
        {{ file.name }} ({{ file.bytes }} bytes)<br>
        <code>{{ file.checksum }}</code>
      </li>
    </ul>
  </section>
</template>
