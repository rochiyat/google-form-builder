# Backup harian: pg_dump PostgreSQL + mirror bucket file (Garage/S3), opsional salinan offsite.
FROM alpine:3.22
RUN apk add --no-cache bash postgresql16-client rclone tzdata
COPY backup.sh restore.sh /usr/local/bin/
RUN chmod +x /usr/local/bin/backup.sh /usr/local/bin/restore.sh
VOLUME /backups
ENTRYPOINT ["/usr/local/bin/backup.sh"]
CMD ["loop"]
