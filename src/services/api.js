// Shared browser API client and Axios error/response helpers.
import axios from 'axios'

export const api = axios.create({
  baseURL: `${import.meta.env.VITE_API_URL || 'http://localhost:4000/api/v1'}`,
  withCredentials: true,
  headers: { 'Content-Type': 'application/json' },
  timeout: 15000,
})

// Axios instance and helper for converting API errors into user-facing messages.
export function getErrorMessage(error) {
  const responseData = error?.response?.data
  const responseMessage = responseData?.message
  const responseError = responseData?.error
  const message = typeof responseMessage === 'string'
    ? responseMessage
    : typeof responseError === 'string'
      ? responseError
      : responseError?.message

  return message
    || (error?.code === 'ECONNABORTED' ? 'The request took too long' : '')
    || (error?.response ? 'Something went wrong. Please try again.' : 'Unable to reach the server')
}
// Shared browser API client and Axios error/response helpers.
// Axios instance and helper for converting API errors into user-facing messages.
