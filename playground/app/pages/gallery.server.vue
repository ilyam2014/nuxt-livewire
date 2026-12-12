<script setup lang="ts">
import { galleryPhotos } from '../data/gallery'

const batchSize = 6
const loaded = state(batchSize)
const photos = computed(() => Array.from({ length: loaded.value }, (_, index) => ({
  ...galleryPhotos[index % galleryPhotos.length]!,
  key: index,
})))

function loadMore() {
  loaded.value += batchSize
}
</script>

<template>
  <main class="gallery">
    <header class="gallery-heading">
      <h1>Landscape gallery</h1>
      <p>Scroll to load more photographs.</p>
    </header>

    <ul id="gallery-grid" class="gallery-grid">
      <li v-for="photo in photos" :key="photo.key">
        <figure>
          <img
            :src="`/gallery-images/${photo.file}.webp`"
            :alt="photo.alt"
            width="800"
            height="600"
            loading="lazy"
            decoding="async"
          >
          <figcaption>{{ photo.title }}</figcaption>
        </figure>
      </li>
    </ul>

    <div :key="loaded" v-intersect.once="loadMore" class="gallery-sentinel">
      <button type="button" aria-controls="gallery-grid" :disabled="$request.pending" @click="loadMore">
        {{ $request.pending ? 'Loading…' : 'Load more photos' }}
      </button>
      <p class="sr-only" role="status">{{ loaded }} photos shown</p>
    </div>
  </main>
</template>

<style scoped>
.gallery-heading {
  margin-block: .5rem 2rem;
}

h1 {
  margin: 0;
  font-size: clamp(2.375rem, 6vw, 4.25rem);
  font-weight: 720;
  letter-spacing: -.07em;
  line-height: 1.05;
}

.gallery-heading p {
  margin: .875rem 0 0;
  color: #496052;
}

.gallery-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 1.5rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

figure {
  margin: 0;
}

img {
  display: block;
  inline-size: 100%;
  block-size: auto;
  aspect-ratio: 4 / 3;
  border-radius: .75rem;
  background: #e5ebe3;
  object-fit: cover;
}

figcaption {
  margin-block-start: .625rem;
  color: #355144;
  font-size: .9rem;
  font-weight: 600;
}

@media (max-width: 800px) {
  .gallery-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 1.25rem;
  }
}

@media (max-width: 470px) {
  .gallery-grid {
    grid-template-columns: 1fr;
  }
}

.gallery-sentinel {
  display: grid;
  justify-items: center;
  min-block-size: 4rem;
  margin-block-start: 2rem;
}

button {
  align-self: start;
  min-inline-size: 10rem;
  border: 1px solid #aebfb4;
  border-radius: .5rem;
  padding: .625rem 1.125rem;
  color: #224e3e;
  background: #fcfdf9;
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}

button:hover {
  background: #e5eee6;
}

button:disabled {
  cursor: wait;
}

.sr-only {
  position: absolute;
  inline-size: 1px;
  block-size: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
</style>
