<script setup lang="ts">
defineProps<{ users: string[] }>()
const showIndex = state(false)

function toggleIndex() {
  showIndex.value = !showIndex.value
}
</script>

<template>
  <div>
    <table>
      <thead>
        <tr><th v-if="showIndex">Index</th><th>Name</th></tr>
      </thead>
      <tbody>
        <tr v-for="(name, index) in users" :key="name">
          <td v-if="showIndex">{{ index + 1 }}</td>
          <td>{{ name }}</td>
        </tr>
      </tbody>
    </table>
    <button @click="toggleIndex">Toggle index</button>
  </div>
</template>
