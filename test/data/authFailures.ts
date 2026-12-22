/**
 * Auth-failure cases for Sauce Labs My Demo App Android 2.2.0.
 *
 * Expected messages are taken from the app source at tag 2.2.0
 * (LoginFragment.loginWithEmail and res/values/strings.xml), not from a device run:
 *   empty username            -> nameErrorTV     "Username is required"
 *   username, empty password  -> passwordErrorTV "Enter Password"
 *   alice@example.com         -> passwordErrorTV "Sorry this user has been locked out."
 * The app accepts any other non-empty username/password pair, so there is no
 * "invalid credentials" path to test on this build (USERS.INVALID.error in users.ts does not
 * exist in the 2.2.0 source).
 *
 * The usernames/password below are the public demo accounts printed on the app's own login
 * screen; they are not personal credentials.
 */
export type AuthFailureCase = {
    id: string;
    description: string;
    username: string;
    password: string;
    expectedError: string;
};

export const MDA_ANDROID_AUTH_FAILURES: AuthFailureCase[] = [
    {
        id: 'empty-username',
        description: 'empty username is rejected',
        username: '',
        password: '',
        expectedError: 'Username is required'
    },
    {
        id: 'empty-password',
        description: 'empty password is rejected',
        username: 'bob@example.com',
        password: '',
        expectedError: 'Enter Password'
    },
    {
        id: 'locked-user',
        description: 'locked-out demo user is rejected',
        username: process.env.MOBILE_LOCKED_USER ?? 'alice@example.com',
        password: process.env.MOBILE_PASS ?? '10203040',
        expectedError: 'Sorry this user has been locked out.'
    }
];
