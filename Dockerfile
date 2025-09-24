# Browser-ready base image (Playwright + Chrome preinstalled)
FROM apify/actor-node-playwright-chrome:20

WORKDIR /usr/src/app

# Install prod deps
COPY package*.json ./
RUN (npm ci --omit=dev --omit=optional) || (npm install --only=prod --omit=optional)

# Copy code
COPY . .

# Start actor
CMD ["node","main.js"]
