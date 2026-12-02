# Test media and licences

All media is synthesised on your machine by [generate.py](generate.py) from FFmpeg's built-in
`lavfi` sources (`testsrc2`, `smptehdbars`, `mandelbrot`, `rgbtestsrc`, `sine`). It contains no
third-party or copyrighted works and may be used freely. Generated files are not committed.

FFmpeg itself is obtained through the `imageio-ffmpeg` Python package (a static FFmpeg build that
includes GPL components such as libx264); it is used as a separate command-line tool and is not
redistributed in this repository.
