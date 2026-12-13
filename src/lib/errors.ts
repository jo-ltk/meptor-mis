/** Error classes shared by the session guards and the licence layer (kept in their own module so neither imports the other). */
export class PermissionError extends Error {
  constructor(message = "You do not have permission to do this.") {
    super(message)
    this.name = "PermissionError"
  }
}

/** The organisation's licence does not allow this (not included, not active, or the user limit is reached). Forbidden for actions and APIs. */
export class LicenceError extends PermissionError {
  constructor(message: string) {
    super(message)
    this.name = "LicenceError"
  }
}
