import { createApi, fetchBaseQuery } from '@reduxjs/toolkit/query/react';

export const filesApi = createApi({
  reducerPath: 'filesApi',
  baseQuery: fetchBaseQuery({ baseUrl: 'http://localhost:4000' }),
  tagTypes: ['Files'],
  endpoints: (builder) => ({
    getFiles: builder.query({
      query: () => '/files',
      providesTags: ['Files'],
    }),
    saveFile: builder.mutation({
      query: (payload) => ({
        url: '/save-file',
        method: 'POST',
        body: payload,
      }),
      invalidatesTags: ['Files'],
    }),
  }),
});

export const { useGetFilesQuery, useSaveFileMutation } = filesApi;
