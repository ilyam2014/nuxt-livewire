import { shallowRef } from 'vue'

export function upload() {
  return shallowRef<File[]>([])
}
