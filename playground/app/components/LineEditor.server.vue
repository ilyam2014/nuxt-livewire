<script setup lang="ts">
const quantity = defineModel<number>({ default: 1 })
const title = defineModel<string>('title', { default: '' })
const clicks = state(0)

function add() {
  quantity.value++
  clicks.value++
}
</script>

<template>
  <section class="line-editor">
    <h2>Child editor</h2>
    <label>Item name <input v-model="title"></label>
    <label>Units <input v-model.number="quantity" type="number" min="1"></label>
    <button @click="add">Add one</button>
    <p>Child clicks: {{ clicks }}</p>
  </section>
</template>
