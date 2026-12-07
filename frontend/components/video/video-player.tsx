import { Expand, Minimize, Pause, Play, Volume2, VolumeX } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useShortcuts } from '@/hooks/use-shortcuts'
import { isButtonLikeTarget, SHORTCUTS } from '@/lib/shortcuts'
import { useLibraryStore } from '@/store/library'
import { formatClock } from './lib/format-clock'

const SEEK_STEP_SECONDS = 5

type WebkitFullscreenVideo = HTMLVideoElement & {
  webkitSupportsFullscreen?: boolean
  webkitEnterFullscreen?: () => void
  webkitExitFullscreen?: () => void
  webkitDisplayingFullscreen?: boolean
}

function tryWebkitFullscreen(media: WebkitFullscreenVideo | null) {
  if (!media) return
  try {
    if (media.webkitDisplayingFullscreen) {
      media.webkitExitFullscreen?.()
    } else if (media.webkitSupportsFullscreen !== false) {
      media.webkitEnterFullscreen?.()
    }
  } catch {
    // Safari throws synchronously when metadata is not ready or gesture expired.
  }
}

interface VideoPlayerProps {
  videoId: string
  active: boolean
  playRequest?: number
}

export function VideoPlayer({
  videoId,
  active,
  playRequest = 0,
}: VideoPlayerProps) {
  const video = useLibraryStore((state) => state.videos[videoId])
  const containerRef = useRef<HTMLDivElement>(null)
  const mediaRef = useRef<HTMLVideoElement>(null)
  const handledPlayRequest = useRef(0)
  const [playing, setPlaying] = useState(false)
  const [muted, setMuted] = useState(false)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState((video?.durationMs ?? 0) / 1000)

  const resolvedVideoId = video?.id

  useEffect(() => {
    const media = mediaRef.current
    const syncFullscreen = () => {
      const webkitFs = Boolean(
        (media as WebkitFullscreenVideo | null)?.webkitDisplayingFullscreen,
      )
      setIsFullscreen(
        document.fullscreenElement === containerRef.current || webkitFs,
      )
    }
    document.addEventListener('fullscreenchange', syncFullscreen)
    media?.addEventListener('webkitbeginfullscreen', syncFullscreen)
    media?.addEventListener('webkitendfullscreen', syncFullscreen)
    return () => {
      document.removeEventListener('fullscreenchange', syncFullscreen)
      media?.removeEventListener('webkitbeginfullscreen', syncFullscreen)
      media?.removeEventListener('webkitendfullscreen', syncFullscreen)
    }
  }, [resolvedVideoId])

  useEffect(() => {
    const media = mediaRef.current
    if (!media || active) return
    media.pause()
    media.currentTime = 0
    setCurrentTime(0)
  }, [active])

  useEffect(() => {
    const media = mediaRef.current
    if (
      !media ||
      !active ||
      !playRequest ||
      playRequest === handledPlayRequest.current
    )
      return
    handledPlayRequest.current = playRequest
    media.currentTime = 0
    setCurrentTime(0)
    void media.play().catch(() => {})
  }, [active, playRequest, resolvedVideoId])

  const togglePlayback = () => {
    const media = mediaRef.current
    if (!media) return
    if (media.paused) void media.play().catch(() => {})
    else media.pause()
  }

  const seek = (seconds: number) => {
    const media = mediaRef.current
    if (!media) return
    const limit = Number.isFinite(media.duration) ? media.duration : duration
    const target = Math.max(0, Math.min(seconds, Math.max(limit, 0)))
    media.currentTime = target
    setCurrentTime(target)
  }

  const toggleMuted = () => {
    const media = mediaRef.current
    if (!media) return
    media.muted = !media.muted
    setMuted(media.muted)
  }

  const toggleFullscreen = () => {
    const container = containerRef.current
    const media = mediaRef.current as WebkitFullscreenVideo | null
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {})
      return
    }
    if (media?.webkitDisplayingFullscreen) {
      tryWebkitFullscreen(media)
      return
    }
    if (container?.requestFullscreen) {
      void container.requestFullscreen().catch(() => {
        tryWebkitFullscreen(media)
      })
      return
    }
    tryWebkitFullscreen(media)
  }

  useShortcuts((event) => {
    if (!active || !video) return
    switch (event.code) {
      case SHORTCUTS.togglePlayback:
        // Let focused buttons keep native Space activation (WAI-ARIA button pattern).
        if (isButtonLikeTarget(event.target)) break
        event.preventDefault()
        if (!event.repeat) togglePlayback()
        break
      case SHORTCUTS.seekBackward:
        event.preventDefault()
        seek((mediaRef.current?.currentTime ?? currentTime) - SEEK_STEP_SECONDS)
        break
      case SHORTCUTS.seekForward:
        event.preventDefault()
        seek((mediaRef.current?.currentTime ?? currentTime) + SEEK_STEP_SECONDS)
        break
      case SHORTCUTS.toggleFullscreen:
        if (!event.repeat) toggleFullscreen()
        break
      case SHORTCUTS.toggleMuted:
        if (!event.repeat) toggleMuted()
        break
    }
  })

  if (!video) return null

  return (
    <div
      ref={containerRef}
      data-video-active={active || undefined}
      className="flex h-full min-h-0 w-full flex-col bg-black"
    >
      <video
        ref={mediaRef}
        key={video.id}
        src={video.path}
        poster={video.cover}
        muted={muted}
        preload="metadata"
        playsInline
        className="h-0 min-h-0 w-full flex-1 cursor-pointer object-contain"
        onClick={togglePlayback}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onVolumeChange={(event) => setMuted(event.currentTarget.muted)}
        onTimeUpdate={(event) =>
          setCurrentTime(event.currentTarget.currentTime)
        }
        onLoadedMetadata={(event) => {
          if (Number.isFinite(event.currentTarget.duration)) {
            setDuration(event.currentTarget.duration)
          }
        }}
        onEnded={() => {
          setPlaying(false)
          setCurrentTime(0)
          if (mediaRef.current) mediaRef.current.currentTime = 0
        }}
      />

      <div className="flex h-12 shrink-0 items-center gap-3 bg-black/90 px-3 text-white">
        <Button
          className="h-8 w-8 bg-transparent text-white hover:bg-white/15"
          onClick={togglePlayback}
          title={playing ? '暂停' : '播放'}
          aria-label={playing ? '暂停' : '播放'}
        >
          {playing ? (
            <Pause className="h-4 w-4" />
          ) : (
            <Play className="h-4 w-4" />
          )}
        </Button>
        <span className="shrink-0 text-xs tabular-nums">
          {formatClock(currentTime)} / {formatClock(duration)}
        </span>
        <input
          aria-label="视频进度"
          type="range"
          min={0}
          max={Math.max(duration, 0)}
          step={0.1}
          value={Math.min(currentTime, duration || 0)}
          onChange={(event) => seek(Number(event.target.value))}
          className="accent-love min-w-0 flex-1 cursor-pointer"
        />
        <Button
          className="h-8 w-8 bg-transparent text-white hover:bg-white/15"
          onClick={(event) => {
            toggleMuted()
            if (event.detail > 0) event.currentTarget.blur()
          }}
          title={muted ? '取消静音' : '静音'}
          aria-label={muted ? '取消静音' : '静音'}
          aria-pressed={muted}
        >
          {muted ? (
            <VolumeX className="h-4 w-4" />
          ) : (
            <Volume2 className="h-4 w-4" />
          )}
        </Button>
        <Button
          className="h-8 w-8 bg-transparent text-white hover:bg-white/15"
          onClick={(event) => {
            toggleFullscreen()
            if (event.detail > 0) event.currentTarget.blur()
          }}
          title={isFullscreen ? '退出全屏' : '全屏'}
          aria-label={isFullscreen ? '退出全屏' : '全屏'}
          aria-pressed={isFullscreen}
        >
          {isFullscreen ? (
            <Minimize className="h-4 w-4" />
          ) : (
            <Expand className="h-4 w-4" />
          )}
        </Button>
      </div>
    </div>
  )
}
