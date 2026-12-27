/** Entities that have translations; the value is the path segment in `/admin/<entity>`. */
export enum ContentEntity {
  tracks = 'tracks',
  courses = 'courses',
  modules = 'modules',
  lessons = 'lessons',
  exercises = 'exercises',
}

/** Parents whose children can be reordered: courses → modules, modules → lessons, lessons → exercises. */
export enum ReorderParent {
  courses = 'courses',
  modules = 'modules',
  lessons = 'lessons',
}
