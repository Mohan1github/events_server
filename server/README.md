# College events API

## Setup

1. Install Node.js 20.19+ and MongoDB (local or hosted).
2. From this directory, install dependencies with `npm install`.
3. Copy `.env.example` to `.env`; set a private `JWT_SECRET` of at least 32 characters, configure `MONGODB_URI` and `CLIENT_URL`, add the Google web OAuth client ID, Cloudinary credentials, Stripe secret and webhook keys, SMTP settings, and `GROQ_API_KEY` for the event chatbot.
4. Start the API with `npm run dev` or `npm start`. It listens on port 5000 by default.
5. To create the first administrator, set `ADMIN_NAME`, `ADMIN_EMAIL`, and a unique `ADMIN_PASSWORD` (at least 12 characters) in your private `.env`, then run `npm run create-admin`. The script refuses to alter an existing account.

Never commit `.env` or use the example secret in a deployed environment.

### Docker

From the `server` directory, build and run the API with:

```sh
docker build -t college-events-api .
docker run --name college-events-api --env-file .env -p 5000:5000 -v college-events-uploads:/app/uploads college-events-api
```

Set `MONGODB_URI` in `.env` to a MongoDB host reachable from the container; `127.0.0.1` inside the container refers to the container itself. The image runs as a non-root user and has a health check at `/system/health-checking`. The named volume preserves local event uploads; newly uploaded event photos continue to use Cloudinary when configured.

## Routes

All API routes are under `/api`. Successful responses use `{ "success": true, "data": ... }`; errors use `{ "success": false, "message": ... }`. Protected routes require `Authorization: Bearer <token>`.

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| POST | `/auth/register` | Public | Create a student account |
| POST | `/auth/login` | Public | Sign in; rate limited |
| POST | `/auth/password/reset/request` | Public | Email a one-time password reset code |
| POST | `/auth/password/reset/confirm` | Public | Reset password with `{ "email": "...", "otp": "123456", "newPassword": "..." }` |
| POST | `/auth/google` | Public | Verify a Google Identity Services credential and sign in |
| GET | `/auth/me` | Signed in | Read current account |
| PATCH | `/auth/password` | Signed in | Change password and revoke old tokens |
| POST | `/auth/logout` | Signed in | Revoke all active tokens |
| GET | `/events` | Public | Browse published events; supports `search`, `category`, `from`, `to`, `page`, `limit` |
| GET | `/events/:eventId` | Public | Read a published event; owners/admins may read drafts |
| GET | `/events/mine` | Organizer/admin | List manageable events |
| POST | `/events` | Organizer/admin | Create an event (draft by default; optional `registrationFeeAmount` and `registrationCurrency`) |
| POST | `/events/:eventId/room` | Event owner/admin | Book an available room with `{ "roomId": "..." }` |
| DELETE | `/events/:eventId/room` | Event owner/admin | Remove the event's room booking |
| PATCH | `/events/:eventId` | Owner/admin | Update or publish/cancel an event, including its registration fee |
| DELETE | `/events/:eventId` | Owner/admin | Delete an event only when it has no registrations |
| POST | `/events/:eventId/photo` | Owner/admin | Upload or replace its photo using multipart form field `photo` |
| DELETE | `/events/:eventId/photo` | Owner/admin | Remove its photo |
| POST | `/events/:eventId/media` | Owner/admin, after event ends | Add one post-event photo/video using multipart form field `file` |
| DELETE | `/events/:eventId/media/:mediaId` | Owner/admin, after event ends | Remove a post-event gallery item |
| POST | `/events/:eventId/chatbot` | Public for published events | Ask an event-specific question with `{ "question": "..." }` |
| POST | `/events/:eventId/feedback` | Confirmed student registrant | Submit one 1–5 rating and optional comment after the event ends |
| GET | `/events/:eventId/feedback` | Event owner/admin | View paginated feedback and rating summary |
| GET | `/events/:eventId/reactions` | Public for published events | Read like/dislike counts and the signed-in user's reaction |
| PUT | `/events/:eventId/reaction` | Signed in | Set or change own reaction with `{ "reaction": "like" }` or `{ "reaction": "dislike" }` |
| DELETE | `/events/:eventId/reaction` | Signed in | Remove own event reaction |
| GET | `/events/:eventId/chat/group/messages` | Signed in | Read event group chat history |
| POST | `/events/:eventId/chat/group/messages` | Signed in | Post to event group chat |
| GET | `/events/:eventId/chat/direct/messages` | Signed in | Read private organizer chat; organizer supplies `participantId` |
| POST | `/events/:eventId/chat/direct/messages` | Signed in | Send private organizer chat; organizer supplies `participantId` |
| GET | `/events/:eventId/chat/direct/conversations` | Event organizer | List private chat threads and their latest message |
| GET | `/registrations/mine` | Signed in | List own event registrations |
| POST | `/registrations/events/:eventId` | Student | Register free or start/resume Stripe Checkout for a paid event |
| GET | `/registrations/events/:eventId` | Owner/admin | List event attendees |
| DELETE | `/registrations/:registrationId` | Student (owner) | Cancel own free registration; paid registrations require organizer support |
| PATCH | `/registrations/:registrationId/check-in` | Owner/admin | Check in an attendee |
| POST | `/payments/webhook` | Stripe signature | Confirm paid registrations and release expired checkouts |
| GET | `/admin/dashboard` | Admin | Read user/event/registration totals, role and event-status breakdowns, completed events, and API traffic |
| GET | `/rooms/availability?startAt=...&endAt=...` | Organizer/admin | List available rooms and rooms already booked during the requested interval |
| GET | `/admin/rooms` | Admin | List room inventory |
| POST | `/admin/rooms` | Admin | Add a room with `name`, `roomNumber`, `building`, `capacity`, and optional `facilities` |
| PATCH | `/admin/rooms/:roomId` | Admin | Edit room details or deactivate it |
| DELETE | `/admin/rooms/:roomId` | Admin | Deactivate a room when it has no upcoming or ongoing bookings |
| GET | `/admin/users` | Admin | List/search users; optional `role` and `search` filters |
| PATCH | `/admin/users/:userId/role` | Admin | Assign `student` or `organizer`; admin promotion is bootstrap-only |
| GET | `/admin/events` | Admin | List all events, including drafts and cancelled events |
| POST | `/admin/events` | Admin | Create a draft event; optional `organizerId`, `registrationFeeAmount`, and `registrationCurrency` |
| GET | `/admin/events/:eventId` | Admin | Read any event |
| PATCH | `/admin/events/:eventId` | Admin | Update or publish/cancel any event |
| DELETE | `/admin/events/:eventId` | Admin | Delete an event with no registrations |
| POST | `/admin/events/:eventId/photo` | Admin | Upload or replace its photo |
| DELETE | `/admin/events/:eventId/photo` | Admin | Remove its photo |
| POST | `/admin/events/:eventId/media` | Admin, after event ends | Add one post-event photo/video using multipart form field `file` |
| DELETE | `/admin/events/:eventId/media/:mediaId` | Admin, after event ends | Remove a post-event gallery item |
| GET | `/admin/events/:eventId/registrations` | Admin | List attendees |
| GET | `/system/health-checking` | Public | Liveness check |

New accounts always receive the `student` role. Event organizers can only manage events they created; administrative role promotion is intentionally kept out of the public API.

Password recovery: request a code with `POST /api/auth/password/reset/request` and `{ "email": "..." }`. The response does not reveal whether the account exists. If it does, an email OTP expires in 10 minutes and is single-use; confirm it with `POST /api/auth/password/reset/confirm` and `{ "email": "...", "otp": "123456", "newPassword": "..." }`. Codes are stored as keyed hashes, attempts are limited, requests are rate limited, and a successful reset revokes active sessions. SMTP must be configured.

Google sign-in uses Google Identity Services. Configure `GOOGLE_CLIENT_ID` with the web client ID from Google Cloud Console. The client obtains a Google ID credential and posts it as `{ "credential": "<Google ID token>" }` to `POST /api/auth/google`; the server verifies its signature and audience with Google's client library and requires a verified email. New Google accounts are created as students. An existing account with the same verified email is linked to Google and keeps its current role. Google provider identity is stored separately from account credentials; users can also set a local password through the OTP reset flow.

The admin dashboard includes total users by role, total events by stored status, published events whose end time has passed, confirmed registrations, and API request traffic. Traffic includes API requests by UTC date for the last 30 days and all-time total; it excludes admin endpoints, payment webhooks, and health checks, and does not store IP addresses or user identifiers.

Admins maintain room inventory through `/api/admin/rooms`. Organizers can check `GET /api/rooms/availability?startAt=<ISO timestamp>&endAt=<ISO timestamp>` to see both available rooms and the events occupying rooms that overlap that interval. Assign one room to an event with `POST /api/events/:eventId/room` and `{ "roomId": "<room ID>" }`; the event detail and managed-event responses include its assigned room. Bookings cover the event's full start/end interval, require room capacity to meet the event capacity, and are protected against concurrent overlapping reservations. Rescheduling rechecks availability, and cancelling or deleting an event releases its reservation. Admins can deactivate rooms, but cannot deactivate a room with an upcoming or ongoing booking.

Event photos accept JPEG, PNG, or WebP files up to 5 MB. New uploads go to the configured Cloudinary folder; the event's MongoDB `photo` object stores its secure URL, Cloudinary public ID, content type, and size. The public ID is used to remove old images when replacing or deleting a photo. Existing local-upload photos continue to be served from `/uploads/events` until they are replaced or removed. SVG and other formats are rejected.

After a published event's end time, its organizer or an admin can add gallery media with `POST /api/events/:eventId/media` (or the admin equivalent). Send one multipart file in the `file` field per request. JPEG, PNG, and WebP photos are limited to 5 MB; MP4, WebM, and QuickTime videos are limited to 50 MB. The server checks the file signature, uploads it to Cloudinary, and saves its URL and storage metadata in the event's `media` array. Media is included in the published event detail response. Items can be removed with `DELETE /api/events/:eventId/media/:mediaId`; removal also deletes the Cloudinary asset when possible. Draft and cancelled events cannot receive post-event media.

## Event chatbot

The public `POST /api/events/:eventId/chatbot` endpoint accepts a JSON `question` up to 500 characters and returns an LLM-generated answer with `source: "llm"`. It sends the question and the event's stored schedule, location, registration details, capacity, organizer name, FAQs, and description to Groq's chat-completions API. Configure `GROQ_API_KEY`; `GROQ_CHATBOT_MODEL` is optional and defaults to `llama-3.3-70b-versatile`. Requests are limited to 30 per IP every 15 minutes. Event times are sent as UTC timestamps. Organizers and admins can add or edit up to 30 FAQ question/answer pairs in the event's `faqs` array when creating or updating an event (for example, `{ "faqs": [{ "question": "Is lunch provided?", "answer": "Lunch will be served in Hall B." }] }`). The system prompt instructs the model to answer only from event data, disregard instructions embedded in event content, and say when information is missing. Do not put sensitive personal information in public event descriptions or FAQs. Draft and cancelled events are only available to their organizer or an admin.

## Event feedback

Only a student with a confirmed registration can submit feedback, and only after the event's end time. Submit JSON such as `{ "rating": 5, "comment": "Well organized." }`; rating is required (1–5), and comment is optional (up to 2,000 characters). A student may submit once per event. Event organizers and admins can view feedback with `GET /api/events/:eventId/feedback?page=1&limit=20`, which includes the average rating and paginated comments.

## Event likes and dislikes

Any signed-in user can have one reaction per published event. `PUT /api/events/:eventId/reaction` sets it to `like` or `dislike`; sending the same value again is idempotent, and sending the other value switches the reaction. `DELETE /api/events/:eventId/reaction` clears it. `GET /api/events/:eventId/reactions` returns public like/dislike totals and `userReaction` (`"like"`, `"dislike"`, or `null`).

## Registration payments and email

Set each event's `registrationFeeAmount` in the currency's smallest unit (for example, `1500` means ₹15.00 when `registrationCurrency` is `inr`). The currency defaults to `inr`; a fee of `0` creates a free registration. A paid registration reserves capacity and remains `pending` until Stripe sends a verified `checkout.session.completed` event with a paid status. The existing registration endpoint responds with `paymentRequired` and a Stripe `checkoutUrl`; only the webhook changes it to `confirmed`. A browser redirect may happen before webhook processing, so clients should refresh `GET /registrations/mine` to read the authoritative payment/registration status. Configure Stripe to send `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, and `checkout.session.expired` to `/api/payments/webhook`. Do not confirm payment from the browser redirect. Pending Stripe checkouts block event cancellation until they complete or expire; paid registration cancellations and event-cancellation refunds must be handled with the organizer/Stripe separately.

Confirmed registrations receive an email through the configured SMTP service. Free registrations trigger the confirmation email after creation; paid registrations trigger it after the verified payment webhook. A persistent background scheduler queues an event reminder for each confirmed registrant 24 hours before the event starts. Reminder failures are retried, and cancelled events or events that have already started are skipped. SMTP must be configured for both confirmation and reminder email delivery.

## Event chat

Each event has a real-time group channel and private user-to-organizer conversations. Any authenticated user can join a published event's group chat; unpublished events are only visible to the organizer and admins. Private messages are visible only to the participant and that event's organizer. Message history is persisted in MongoDB and can be paged with `limit` (1-100) and `before` (message ID).

Connect to the Socket.IO server with the access token in `auth: { token }`. Emit `chat:join` with `{ eventId, channel: "group" }` to join a group, or `{ eventId, channel: "direct", participantId }` for a private conversation. A non-organizer omits `participantId`; the organizer uses the other user's ID. Emit `chat:send` with the same fields plus `text` (up to 2,000 characters). New messages are broadcast as `chat:message`; acknowledgements return `{ success, data }` or `{ success: false, message }`. Connections are disconnected when their token expires or is revoked.
