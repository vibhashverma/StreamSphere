class MediaRejected(Exception):
    """The input itself is unacceptable. Retrying cannot help."""


class ProcessingError(Exception):
    """A step failed for a reason that may be temporary. The job may be retried."""


class Aborted(Exception):
    """The lease was lost or the worker is shutting down."""
