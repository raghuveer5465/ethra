export function toCard(v) {
  return {
    id: v.id ?? v.video_id,
    title: v.title?.text?.trim() ?? '',
    channel: v.author?.name?.trim() ?? '',
    channelId: v.author?.id ?? '',
    channelLogo: v.author?.best_thumbnail?.url ?? v.author?.thumbnails?.[0]?.url ?? '',
    thumbnail: v.best_thumbnail?.url ?? v.thumbnails?.[0]?.url ?? (v.video_id ? `https://i.ytimg.com/vi/${v.video_id}/hqdefault.jpg` : ''),
    viewsText: v.view_count?.text ?? v.short_view_count?.text ?? '',
    publishedText: v.published?.text ?? '',
    durationText: v.duration?.text ?? '',
    durationSeconds: v.duration?.seconds ?? 0,
    isLive: v.is_live ?? false
  };
}
