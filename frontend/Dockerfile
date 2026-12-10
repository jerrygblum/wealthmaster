FROM node:24-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm install
COPY . .
ARG VITE_API_BASE_URL=/api/v1
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL
RUN npm run build
ARG VCS_REF=local
RUN printf '{"revision":"%s"}\n' "$VCS_REF" > dist/version.json

FROM nginx:1.29-alpine
COPY nginx.demo.conf /etc/nginx/demo.conf
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
