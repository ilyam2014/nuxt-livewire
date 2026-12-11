<script setup lang="ts">
import GallerySentinel from '../components/GallerySentinel.vue'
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

    <GallerySentinel :loaded="loaded" @load-more="loadMore" />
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
</style>
